/** Resultado e detalhes de uma sessão (modal nativo: foco preso e fundo inerte). */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ExRef } from '../api';
import { study, type SessionDetailData } from './api';
import { clock, duration } from './visibility';

export const grade = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toFixed(1).replace('.', ','));
export const dateTime = (epoch: number) => new Date(epoch * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const hour = (epoch: number) => new Date(epoch * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
export const STATUS_LABEL = { running: 'Em andamento', paused: 'Pausada', completed: 'Concluída', stopped: 'Encerrada antes' } as const;

interface Props {
  id: string;
  result: boolean;
  /** muda quando a sessão muda de estado: o detalhe aberto se atualiza */
  version?: number;
  /** `seen` = o conteúdo chegou a ser mostrado */
  onClose(seen: boolean): void;
  onViewDetails?(): void;
  onOpenReference(r: ExRef): void;
  onOpenLab(exerciseId: string): void;
}

export function SessionDetail({ id, result, version, onClose, onViewDetails, onOpenReference, onOpenLab }: Props) {
  const [data, setData] = useState<SessionDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const downOutside = useRef(false);
  const close = () => onClose(!!data);

  useEffect(() => {
    let alive = true;
    setError(null);
    study.detail(id).then((x) => { if (alive) setData(x); }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [id, version, attempt]);

  useEffect(() => {
    const el = dialog.current!;
    const opener = document.activeElement as HTMLElement | null;
    el.showModal();
    // o resultado aparece sozinho: foco no diálogo, para um Enter em andamento não o dispensar
    (result ? el : closer.current!).focus();
    return () => {
      el.close();
      const back = opener?.isConnected && opener !== document.body ? opener : document.querySelector<HTMLElement>('[data-nav][aria-current="page"]');
      back?.focus();
    };
  }, [result]);

  const esc = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) close();
  };

  const done = data?.activities.filter((a) => a.kind === 'exercise_done' || a.kind === 'lab_graded') ?? [];
  const counted = data?.pages.filter((p) => p.counted) ?? [];
  const byDoc = new Map<string, typeof counted>();
  for (const p of counted) byDoc.set(p.document_id, [...(byDoc.get(p.document_id) ?? []), p]);

  return (
    <dialog ref={dialog} className="st-modal" tabIndex={-1} aria-label={result ? 'Resultado da sessão' : 'Detalhes da sessão'}
      data-modal={result ? 'result' : 'detail'} data-id={id} onKeyDown={esc}
      onCancel={(e) => { e.preventDefault(); close(); }}
      onClose={() => { if (dialog.current && !dialog.current.open) close(); }}
      onMouseDown={(e) => { downOutside.current = e.target === e.currentTarget; }}
      // clicar fora fecha o detalhe; o resultado só sai por um botão ou Esc
      onClick={(e) => { if (!result && downOutside.current && e.target === e.currentTarget) close(); }}>
      <div className="st-modal-box">
        <header>
          <h2>{result ? 'Resultado da sessão' : 'Detalhes da sessão'}</h2>
          <button ref={closer} className="st-x" data-action="close-modal" aria-label="Fechar" onClick={close}>×</button>
        </header>
        {error && (
          <div className="st-warn" role="alert">
            <span>{data ? 'Não foi possível atualizar' : 'Não foi possível carregar'}: {error}</span>
            <button data-action="retry-detail" onClick={() => setAttempt((n) => n + 1)}>Tentar de novo</button>
          </div>
        )}
        {!data && !error && <div className="loading">Carregando…</div>}
        {data && (
          <div className="st-modal-body">
            <div className="st-score-row">
              <div className="st-score" data-field="score"><b>{grade(data.score)}</b><span>de 10</span></div>
              <div>
                <strong>{data.name || data.subject || 'Sessão de estudo'}</strong>
                <p>{data.score_detail?.comment ?? STATUS_LABEL[data.status]}</p>
                <small>
                  {STATUS_LABEL[data.status]} · {dateTime(data.started_at)}{data.ended_at ? ` – ${hour(data.ended_at)}` : ''}
                  {data.subject && data.name ? ` · ${data.subject}` : ''}
                </small>
              </div>
            </div>

            <dl className="st-facts">
              <div><dt>Planejado</dt><dd>{duration(data.planned_seconds)}</dd></div>
              <div><dt>Efetivo</dt><dd>{duration(data.effective_seconds)}</dd></div>
              <div><dt>Conclusão</dt><dd>{Math.round((100 * data.effective_seconds) / data.planned_seconds)}%</dd></div>
              <div><dt>Páginas</dt><dd>{data.pages_viewed}</dd></div>
              <div><dt>Exercícios</dt><dd>{data.exercises_done}</dd></div>
              <div><dt>Desempenho</dt><dd>{grade(data.performance)}</dd></div>
            </dl>

            {data.score_detail && (
              <section>
                <h3>Como a nota foi calculada</h3>
                <table>
                  <thead><tr><th>Critério</th><th>Pontos</th><th>Peso</th><th>Por quê</th></tr></thead>
                  <tbody>
                    {Object.entries(data.score_detail.dimensions).map(([key, d]) => (
                      <tr key={key} data-dim={key} data-applicable={d.applicable ? '1' : '0'}>
                        <td>{d.label}</td>
                        <td>{d.applicable ? grade(d.score) : 'não se aplica'}</td>
                        <td>{d.applicable ? `${Math.round(d.weight * 100)}%` : '—'}</td>
                        <td>{d.explanation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <small>
                  {data.score_detail.dimensions.pages.applicable && data.page_goal_basis && `Meta de páginas ${data.page_goal_basis}. `}
                  {data.score_detail.dimensions.exercises.applicable && data.exercise_goal_basis && `Meta de exercícios ${data.exercise_goal_basis}.`}
                </small>
              </section>
            )}

            {!result && (
              <>
                <section>
                  <h3>Documentos e páginas</h3>
                  {data.documents.length > 0 && <p>Escolhidos no início: {data.documents.map((d) => d.name).join(', ')}</p>}
                  {byDoc.size === 0 && <p className="st-empty">Nenhuma página contabilizada (mínimo de {data.min_page_seconds} s de leitura).</p>}
                  {[...byDoc.values()].map((pages) => (
                    <div key={pages[0].document_id} className="st-doc">
                      <b>{pages[0].document_name}</b>
                      <div className="st-chips">
                        {pages.sort((a, b) => a.page - b.page).map((p) => (
                          <button key={p.page} disabled={!p.slot} title={p.slot ? `${duration(p.seconds)} · abrir no Leitor` : `${duration(p.seconds)} · documento não está mais carregado`}
                            onClick={() => { close(); onOpenReference({ slot: p.slot!, page: p.page, document_id: p.document_id, file_name: p.document_name }); }}>
                            p. {p.page}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </section>
                <section>
                  <h3>Exercícios e correções</h3>
                  {done.length === 0 && <p className="st-empty">Nenhum exercício concluído.</p>}
                  <ul className="st-list">
                    {done.map((a) => (
                      <li key={a.kind + a.ref}>
                        <span>{a.title}{a.detail.outcome ? ` · ${a.detail.outcome}` : ''}</span>
                        <b>{grade(a.score)}</b>
                        {a.available && <button onClick={() => { close(); onOpenLab(a.detail.exercise_id!); }}>Abrir no Laboratório</button>}
                      </li>
                    ))}
                  </ul>
                </section>
                <details>
                  <summary>Pausas ({data.pauses.length})</summary>
                  {data.pauses.length === 0 && <p className="st-empty">Sem pausas.</p>}
                  <ul className="st-list">
                    {data.pauses.map((p) => (
                      <li key={p.from}><span>{hour(p.from)} – {p.to ? hour(p.to) : 'fim'}</span>{p.to && <b>{clock(p.to - p.from)}</b>}</li>
                    ))}
                  </ul>
                </details>
                <details>
                  <summary>Linha do tempo</summary>
                  <ol className="st-timeline">
                    {data.timeline.map((e, i) => (
                      <li key={i}><time>{hour(e.at)}</time><span>{TIMELINE[e.kind] ? `${TIMELINE[e.kind]}: ${e.text}` : e.text}</span>{e.score !== null && <b>{grade(e.score)}</b>}</li>
                    ))}
                  </ol>
                </details>
              </>
            )}
          </div>
        )}
        {result && (
          <footer>
            <button data-action="view-details" onClick={onViewDetails}>Ver detalhes</button>
            <button className="primary" data-action="close-result" onClick={close}>Fechar</button>
          </footer>
        )}
      </div>
    </dialog>
  );
}

const TIMELINE: Record<string, string> = {
  exercise_started: 'Exercício iniciado',
  exercise_done: 'Exercício respondido',
  lab_started: 'Laboratório iniciado',
  lab_submitted: 'Código enviado',
  lab_graded: 'Correção recebida',
};
