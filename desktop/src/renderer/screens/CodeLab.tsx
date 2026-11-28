import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { codelab, type ExRef, type LabExercise, type LabGrade, type LabHistoryItem, type LabStatus } from '../api';
import { CodeEditor, SEVERITY_LABEL, type CodeEditorHandle, type LineNote } from '../codelab/CodeEditor';
import { StatusPanel } from '../exercises/parts';
import { GlassButton } from '../ui/GlassButton';
import { GlassPanel } from '../ui/GlassPanel';

interface Props {
  onOpenReader(): void;
  onOpenSettings(): void;
  onOpenReference(r: ExRef): void;
}

const STATUS_TEXT = { met: 'atendido', partial: 'parcial', unmet: 'não atendido' } as const;
const fmt = (n: number) => n.toFixed(1).replace('.', ',');
const when = (iso: string) => { try { return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); } catch { return iso; } };
const errMsg = (e: unknown) => (e as Error).message || 'Falha inesperada.';
const needsSettings = (m: string) => /chave|Configura/i.test(m);

/** Referências aos PDFs (abrem o Leitor na página). */
function Refs({ refs, onOpen }: { refs: ExRef[]; onOpen(r: ExRef): void }) {
  const seen = new Set<string>();
  const list = refs.filter((r) => { const k = `${r.slot}:${r.page}`; if (seen.has(k)) return false; seen.add(k); return true; });
  if (!list.length) return null;
  return (
    <div className="lab-refs">
      {list.map((r) => (
        <button key={`${r.slot}${r.page}`} className="lab-chip ref" data-ref={`${r.slot}:${r.page}`} onClick={() => onOpen(r)}>
          {r.file_name} · p. {r.page}
        </button>
      ))}
    </div>
  );
}

/** Laboratório de Código: desafio a partir dos PDFs, editor, correção com observações nas linhas e solução. */
export function CodeLab({ onOpenReader, onOpenSettings, onOpenReference }: Props) {
  const [status, setStatus] = useState<LabStatus | null>(null);
  const [exercise, setExercise] = useState<LabExercise | null>(null);
  const [code, setCode] = useState('');
  const [grade, setGrade] = useState<LabGrade | null>(null);
  const [notes, setNotes] = useState<LineNote[]>([]);
  const [busy, setBusy] = useState<null | 'generate' | 'grade' | 'solution' | 'hint' | 'load'>(null);
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState('');
  const [showSolution, setShowSolution] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<LabHistoryItem[]>([]);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [narrowEditors, setNarrowEditors] = useState(false);
  const editor = useRef<CodeEditorHandle>(null);
  const editorsRef = useRef<HTMLDivElement>(null);
  const saveTimer = useRef(0);
  const pending = useRef<{ id: string; code: string } | null>(null);
  const loaded = useRef<{ id: string; code: string } | null>(null);

  /** Grava já o rascunho que estava esperando (antes de trocar de exercício ou sair da tela). */
  const flushSave = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    const p = pending.current;
    pending.current = null;
    if (p) void codelab.saveCode(p.id, p.code).catch(() => undefined);
  }, []);
  useEffect(() => () => flushSave(), [flushSave]);

  // disponibilidade acompanha os PDFs do Leitor (reavaliada a cada poucos segundos e ao voltar à tela)
  const refreshStatus = useCallback(async () => {
    try { setStatus(await codelab.status()); } catch (e) { setError(errMsg(e)); }
  }, []);
  useEffect(() => {
    void refreshStatus();
    const t = window.setInterval(() => void refreshStatus(), 2500);
    return () => window.clearInterval(t);
  }, [refreshStatus]);
  const langs = status?.profile?.languages ?? [];
  useEffect(() => { if (langs.length && !langs.some((l) => l.id === language)) setLanguage(langs[0].id); }, [langs.map((l) => l.id).join(','), language]);

  const loadHistory = useCallback(async () => { try { setHistory(await codelab.history()); } catch { /* lista vazia */ } }, []);
  useEffect(() => { void loadHistory(); }, [loadHistory]);

  // último exercício aberto: retoma onde parou
  useEffect(() => {
    let last: string | null = null;
    try { last = localStorage.getItem('estudotron.codelab.last'); } catch { /* sem armazenamento */ }
    if (last) void open(last);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = (ex: LabExercise) => {
    flushSave();
    loaded.current = { id: ex.id, code: ex.code };
    setExercise(ex);
    setCode(ex.code);
    setGrade(ex.last_grade && ex.last_grade.code === ex.code ? ex.last_grade : null);
    setNotes(ex.last_grade && ex.last_grade.code === ex.code ? ex.last_grade.annotations : []);
    setShowSolution(!!ex.solution);
    setSaved('idle');
    try { localStorage.setItem('estudotron.codelab.last', ex.id); } catch { /* sem armazenamento */ }
  };

  const open = async (id: string) => {
    setBusy('load');
    setError(null);
    try { apply(await codelab.get(id)); setHistoryOpen(false); } catch { try { localStorage.removeItem('estudotron.codelab.last'); } catch { /* */ } } finally { setBusy(null); }
  };

  const generate = async () => {
    setBusy('generate');
    setError(null);
    try {
      apply(await codelab.generate(language || undefined));
      void loadHistory();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };

  // salva o rascunho sozinho (o código do aluno nunca é alterado pela correção)
  const onCode = (v: string) => {
    setCode(v);
    if (!exercise) return;
    if (loaded.current && loaded.current.id === exercise.id && loaded.current.code === v) return; // texto recém-carregado
    loaded.current = null;
    setSaved('saving');
    window.clearTimeout(saveTimer.current);
    const id = exercise.id;
    pending.current = { id, code: v };
    saveTimer.current = window.setTimeout(() => {
      pending.current = null;
      codelab.saveCode(id, v).then(() => setSaved('saved')).catch(() => setSaved('idle'));
    }, 700);
  };

  const runGrade = async () => {
    if (!exercise) return;
    setBusy('grade');
    setError(null);
    const current = editor.current?.getValue() ?? code;
    try {
      const g = await codelab.grade(exercise.id, current);
      setGrade(g);
      setNotes(g.annotations);
      setExercise((ex) => ex && { ...ex, submissions: [...ex.submissions, { id: g.submission_id, created_at: g.created_at, score: g.score }],
        best_score: Math.max(ex.best_score ?? 0, g.score) });
      void loadHistory();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };

  const runSolution = async () => {
    if (!exercise) return;
    if (exercise.solution) { setShowSolution((s) => !s); return; }
    setBusy('solution');
    setError(null);
    try {
      const s = await codelab.solution(exercise.id);
      setExercise((ex) => ex && { ...ex, solution: s });
      setShowSolution(true);
      void loadHistory();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };

  const runHint = async () => {
    if (!exercise) return;
    setBusy('hint');
    try {
      const h = await codelab.hint(exercise.id);
      setExercise((ex) => ex && { ...ex, hints: h.hints });
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };

  // código esperado lado a lado quando há espaço; um embaixo do outro em área estreita
  useEffect(() => {
    const el = editorsRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setNarrowEditors(e.contentRect.width < 720));
    ro.observe(el);
    return () => ro.disconnect();
  }, [exercise?.id]);

  const sortedNotes = useMemo(() => [...notes].sort((a, b) => a.line - b.line), [notes]);
  const counts = useMemo(() => notes.reduce<Record<string, number>>((acc, n) => ({ ...acc, [n.severity]: (acc[n.severity] ?? 0) + 1 }), {}), [notes]);
  const available = !!status?.available;

  // ---------- estados sem exercício ----------
  const header = (
    <header className="head lab-head">
      <h1>Laboratório de Código</h1>
      {available && langs.length > 1 && (
        <label className="lab-lang">
          <span>Linguagem</span>
          <GlassPanel className="lab-select" radius={17} bevel={12}>
          <select value={language} onChange={(e) => setLanguage(e.target.value)} data-field="lab-language" aria-label="Linguagem do próximo exercício">
            {langs.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
          </GlassPanel>
        </label>
      )}
      <GlassButton className="btn" variant="lens" radius={21} bevel={18} data-action="lab-history" aria-pressed={historyOpen}
        onClick={() => { setHistoryOpen((o) => !o); void loadHistory(); }}>Histórico</GlassButton>
      <GlassButton className="btn" variant="primary" radius={21} bevel={18} data-action="lab-generate"
        disabled={!available || busy !== null} title={available ? undefined : status?.message}
        onClick={() => void generate()}>{busy === 'generate' ? 'Gerando…' : 'Gerar exercício'}</GlassButton>
    </header>
  );

  const historyPanel = historyOpen && (
    <div className="lab-history" role="dialog" aria-label="Histórico de exercícios" data-panel="lab-history">
      <div className="lab-history-head"><b>Exercícios anteriores</b><button className="cv-icon" aria-label="Fechar histórico" onClick={() => setHistoryOpen(false)}>×</button></div>
      {history.length === 0 && <div className="cv-note">Nenhum exercício ainda.</div>}
      <div className="lab-history-list">
        {history.map((h) => (
          <button key={h.id} className={'cv-row' + (exercise?.id === h.id ? ' current' : '')} data-history={h.id} onClick={() => void open(h.id)}>
            <span className="cv-row-main">
              <b>{h.title}</b>
              <small>{[h.language, h.difficulty, h.subject, when(h.created_at)].join(' · ')}</small>
            </span>
            <span className="lab-hscore" title="Melhor nota">{h.best_score != null ? fmt(h.best_score) : h.submissions ? '0' : '—'}</span>
          </button>
        ))}
      </div>
    </div>
  );

  if (!exercise) {
    const centered = !status || !available || busy === 'generate';
    return (
      <>
        {header}
        <div className="screen codelab" data-centered={centered ? '1' : '0'} data-state={status?.state ?? 'loading'}>
          {historyPanel}
          {!status && <StatusPanel kind="loading" title="Analisando os PDFs…" />}
          {status && !available && (
            <StatusPanel kind="info" title={status.state === 'indexing' ? 'Aguardando a indexação' : 'Laboratório indisponível no momento'}
              detail={status.message}>
              <GlassButton variant="primary" radius={21} bevel={18} data-action="to-reader" onClick={onOpenReader}>Ir para o Leitor de PDFs</GlassButton>
            </StatusPanel>
          )}
          {status && available && busy === 'generate' && (
            <StatusPanel kind="loading" title="Criando seu desafio…" detail={`A IA está lendo ${status.documents.map((d) => d.name).join(' e ')}.`} />
          )}
          {status && available && busy !== 'generate' && status.profile && (
            <GlassPanel className="lab-intro" radius={28} bevel={18} data-panel="lab-profile">
              <h2>Conteúdo de programação identificado</h2>
              <p className="hint">Os desafios saem dos PDFs abertos no Leitor. Você escreve o código, pede a correção e só vê a solução se quiser.</p>
              <dl className="lab-profile">
                <dt>Linguagens</dt><dd>{status.profile.languages.map((l) => <span key={l.id} className="lab-chip">{l.label}</span>)}{!status.profile.languages.length && <span className="hint">nenhuma específica</span>}</dd>
                {status.profile.frameworks.length > 0 && (<><dt>Bibliotecas</dt><dd>{status.profile.frameworks.map((f) => <span key={f} className="lab-chip">{f}</span>)}</dd></>)}
                <dt>Assuntos</dt><dd>{status.profile.concepts.slice(0, 10).map((c) => <span key={c} className="lab-chip soft">{c}</span>)}</dd>
                <dt>Nível aparente</dt><dd>{status.profile.difficulty}</dd>
                <dt>Exemplos de código</dt><dd>{status.profile.code_pages.slice(0, 6).join(', ') || '—'}</dd>
              </dl>
              {error && <div className="msg error" role="alert">{error}{needsSettings(error) && <> <button className="linklike" onClick={onOpenSettings}>Abrir Configurações</button></>}</div>}
              <GlassButton variant="primary" radius={21} bevel={18} data-action="lab-generate-intro" onClick={() => void generate()}>Gerar exercício</GlassButton>
            </GlassPanel>
          )}
        </div>
      </>
    );
  }

  // ---------- exercício aberto ----------
  const ex = exercise;
  const reqStatus = (i: number) => grade?.requirements.find((r) => r.index === i + 1)?.status;
  return (
    <>
      {header}
      <div className="screen codelab lab" data-state="exercise" data-exercise={ex.id} data-solution={showSolution && ex.solution ? '1' : '0'}>
        {historyPanel}
        {!available && status && (
          <div className="msg info lab-warn" role="status" data-banner="lab-unavailable">{status.message} Você ainda pode terminar e corrigir este exercício.</div>
        )}
        {/* Área 1 — enunciado */}
        <GlassPanel as="section" className="lab-pane lab-statement" radius={26} bevel={18} aria-label="Enunciado" data-area="statement">
          <div className="lab-scroll">
          <h2 className="lab-title">{ex.title}</h2>
          <div className="lab-tags">
            <span className="lab-chip strong" data-tag="language">{ex.language_label}</span>
            <span className="lab-chip" data-tag="difficulty">{ex.difficulty}</span>
            <span className="lab-chip soft">{ex.kind}</span>
            {ex.technologies.map((t) => <span key={t} className="lab-chip soft">{t}</span>)}
          </div>
          <p className="lab-text">{ex.description}</p>
          <p className="lab-objective"><b>Objetivo:</b> {ex.objective}</p>
          <h3>Requisitos</h3>
          <ol className="lab-reqs">
            {ex.requirements.map((r, i) => {
              const st = reqStatus(i);
              return <li key={i} data-status={st ?? 'none'}><span>{r}</span>{st && <small className={`lab-st ${st}`}>{STATUS_TEXT[st]}</small>}</li>;
            })}
          </ol>
          {ex.constraints.length > 0 && (<><h3>Restrições</h3><ul className="lab-list">{ex.constraints.map((c, i) => <li key={i}>{c}</li>)}</ul></>)}
          {ex.examples.length > 0 && (
            <>
              <h3>Exemplos</h3>
              {ex.examples.map((e, i) => (
                <div key={i} className="lab-example">
                  {e.input && <div><small>Entrada</small><code>{e.input}</code></div>}
                  {e.output && <div><small>Saída esperada</small><code>{e.output}</code></div>}
                  {e.explanation && <p>{e.explanation}</p>}
                </div>
              ))}
            </>
          )}
          {ex.usage_example && (<><h3>Uso</h3><pre className="lab-pre">{ex.usage_example}</pre></>)}
          <h3>Critérios de avaliação</h3>
          <ul className="lab-list">{ex.criteria.map((c, i) => <li key={i}>{c.text} <small className="hint">(peso {c.weight})</small></li>)}</ul>
          <h3>Material</h3>
          <Refs refs={ex.references} onOpen={onOpenReference} />
          <div className="lab-hints" data-panel="lab-hints">
            {ex.hints.map((h, i) => <div key={i} className="lab-hint" data-hint={i + 1}><b>Dica {i + 1}</b><p>{h}</p></div>)}
          </div>
          </div>
          <div className="lab-foot">
            {ex.hints.length < ex.hints_total ? (
              <GlassButton className="sm" variant="lens" radius={17} bevel={14} data-action="lab-hint" disabled={busy !== null} onClick={() => void runHint()}>
                {ex.hints.length === 0 ? 'Pedir uma dica' : 'Próxima dica'} ({ex.hints.length + 1}/{ex.hints_total})
              </GlassButton>
            ) : <span className="hint">Todas as dicas foram mostradas.</span>}
          </div>
        </GlassPanel>

        {/* Área 2 — editor do aluno (e código esperado ao lado) */}
        <GlassPanel as="section" className="lab-pane lab-code" radius={26} bevel={18} aria-label="Editor de código" data-area="editor">
          <div className="lab-toolbar">
            <span className="lab-file">{ex.language_label}</span>
            <span className="lab-saved" data-saved={saved}>{saved === 'saving' ? 'salvando…' : saved === 'saved' ? 'rascunho salvo' : ''}</span>
            <span className="lab-spacer" />
            {notes.length > 0 && (
              <GlassButton className="sm" variant="film" radius={17} bevel={12} data-action="lab-clear" onClick={() => setNotes([])}>Limpar marcações</GlassButton>
            )}
            <GlassButton className="sm" variant={showSolution ? 'primary' : 'lens'} radius={17} bevel={14} data-action="lab-solution" aria-pressed={showSolution}
              disabled={busy !== null} onClick={() => void runSolution()}>
              {busy === 'solution' ? 'Gerando…' : showSolution ? 'Ocultar código esperado' : 'Mostrar código esperado'}
            </GlassButton>
            <GlassButton className="sm" variant="primary" radius={17} bevel={14} data-action="lab-grade" disabled={busy !== null}
              onClick={() => void runGrade()}>{busy === 'grade' ? 'Corrigindo…' : 'Corrigir código'}</GlassButton>
          </div>
          {error && <div className="msg error" role="alert" data-error="lab">{error}{needsSettings(error) && <> <button className="linklike" onClick={onOpenSettings}>Abrir Configurações</button></>}</div>}
          <div ref={editorsRef} className="lab-editors" data-split={showSolution && ex.solution ? (narrowEditors ? 'vertical' : 'horizontal') : 'none'}>
            <div className="lab-editor-box">
              <div className="lab-editor-label">Seu código</div>
              <CodeEditor ref={editor} docKey={ex.id} value={code} language={ex.language} notes={notes} onChange={onCode}
                ariaLabel="Seu código" dataRole="student" />
            </div>
            {showSolution && ex.solution && (
              <div className="lab-editor-box solution">
                <div className="lab-editor-label">Código esperado (referência — não substitui o seu)</div>
                <CodeEditor docKey={`${ex.id}:solution`} value={ex.solution.code} language={ex.language} readOnly
                  ariaLabel="Código esperado" dataRole="solution" />
              </div>
            )}
          </div>
        </GlassPanel>

        {/* Área 3 — feedback e solução */}
        <GlassPanel as="section" className="lab-pane lab-feedback" radius={26} bevel={18} aria-label="Correção" data-area="feedback">
          <div className="lab-scroll">
          {!grade && busy !== 'grade' && (
            <div className="lab-empty">
              <b>Escreva sua solução e clique em “Corrigir código”.</b>
              <p>A IA analisa o código (sem executá-lo), dá a nota pelos critérios do exercício e marca as linhas: <span className="sev error">erro</span>, <span className="sev warning">atenção</span>, <span className="sev suggestion">sugestão</span> e <span className="sev correct">correto</span>. Passe o mouse sobre uma linha marcada para ver a explicação.</p>
              {ex.submissions.length > 0 && <p className="hint">Você já corrigiu este exercício {ex.submissions.length} vez(es); melhor nota {fmt(ex.best_score ?? 0)}.</p>}
            </div>
          )}
          {busy === 'grade' && <div className="cv-note" data-state="grading">Corrigindo seu código…</div>}
          {grade && (
            <div className="lab-grade" data-panel="lab-grade">
              <div className="lab-score">
                <div className="lab-score-num" data-score={grade.score}><b>{fmt(grade.score)}</b><span>/10</span></div>
                <div className="lab-score-meta">
                  <span>{grade.requirements_pct}% dos requisitos</span>
                  <div className="lab-bar"><i style={{ width: `${grade.requirements_pct}%` }} /></div>
                  <small>{(['error', 'warning', 'suggestion', 'correct'] as const).filter((s) => counts[s]).map((s) => `${counts[s]} ${SEVERITY_LABEL[s].toLowerCase()}`).join(' · ') || 'sem observações nas linhas'}</small>
                </div>
              </div>
              <p className="lab-text">{grade.summary}</p>
              {sortedNotes.length > 0 && (
                <>
                  <h3>Observações no código</h3>
                  <div className="lab-notes">
                    {sortedNotes.map((n, i) => (
                      <button key={i} className={`lab-note ${n.severity}`} data-note={n.line} onClick={() => editor.current?.revealLine(n.line)}>
                        <span className="lab-note-line">L{n.line}{n.end_line > n.line ? `–${n.end_line}` : ''}</span>
                        <span><b>{n.title}</b><small>{n.explanation}</small></span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {grade.code !== code && notes.length > 0 && <p className="hint">O código mudou desde a correção; as marcações acompanham as linhas editadas. Corrija de novo para uma avaliação atualizada.</p>}
              <h3>Critérios</h3>
              <ul className="lab-results">
                {grade.criteria.map((c) => <li key={c.index} data-status={c.status}><span className={`lab-st ${c.status}`}>{STATUS_TEXT[c.status]}</span><span>{c.text} <small className="hint">(peso {c.weight})</small>{c.comment && <small>{c.comment}</small>}</span></li>)}
              </ul>
              {grade.positives.length > 0 && (<><h3>Pontos positivos</h3><ul className="lab-list good">{grade.positives.map((p, i) => <li key={i}>{p}</li>)}</ul></>)}
              {grade.errors.length > 0 && (<><h3>Erros encontrados</h3><ul className="lab-list bad">{grade.errors.map((p, i) => <li key={i}>{p}</li>)}</ul></>)}
              {grade.suggestions.length > 0 && (<><h3>Sugestões</h3><ul className="lab-list">{grade.suggestions.map((p, i) => <li key={i}>{p}</li>)}</ul></>)}
              {grade.explanations.length > 0 && (<><h3>Para entender melhor</h3>{grade.explanations.map((p, i) => <p key={i} className="lab-text">{p}</p>)}</>)}
              <Refs refs={grade.references} onOpen={onOpenReference} />
            </div>
          )}
          {showSolution && ex.solution && (
            <div className="lab-solution-notes" data-panel="lab-solution">
              <h3>Sobre o código esperado</h3>
              <p className="lab-text">{ex.solution.explanation}</p>
              {ex.solution.decisions.length > 0 && <ul className="lab-list">{ex.solution.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul>}
              <p className="hint">Outras implementações podem estar corretas: o que conta são os requisitos.</p>
            </div>
          )}
          </div>
        </GlassPanel>
      </div>
    </>
  );
}
