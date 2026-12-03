/** Resultado e detalhes de uma sessão (modal). */
import { useEffect, useState } from 'react';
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
  onClose(): void;
  onOpenReference(r: ExRef): void;
  onOpenLab(exerciseId: string): void;
}

export function SessionDetail({ id, result, onClose, onOpenReference, onOpenLab }: Props) {
  const [data, setData] = useState<SessionDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { study.detail(id).then(setData).catch((e: Error) => setError(e.message)); }, [id]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const done = data?.activities.filter((a) => a.kind === 'exercise_done' || a.kind === 'lab_graded') ?? [];
  const counted = data?.pages.filter((p) => p.counted) ?? [];
  const byDoc = new Map<string, typeof counted>();
  for (const p of counted) byDoc.set(p.document_id, [...(byDoc.get(p.document_id) ?? []), p]);

  return (
    <div className="st-modal-back" onClick={onClose}>
      <div className="st-modal" role="dialog" aria-modal="true" aria-label={result ? 'Resultado da sessão' : 'Detalhes da sessão'}
        data-modal={result ? 'result' : 'detail'} onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{result ? 'Resultado da sessão' : 'Detalhes da sessão'}</h2>
          <button className="st-x" data-action="close-modal" aria-label="Fechar" autoFocus onClick={onClose}>×</button>
        </header>
        {error && <div className="msg error" role="alert">{error}</div>}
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
                  {data.page_goal_basis && `Meta de páginas ${data.page_goal_basis}. `}
                  {data.exercise_goal_basis && `Meta de exercícios ${data.exercise_goal_basis}.`}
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
                            onClick={() => { onClose(); onOpenReference({ slot: p.slot!, page: p.page, document_id: p.document_id, file_name: p.document_name }); }}>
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
                        {a.available && <button onClick={() => { onClose(); onOpenLab(a.detail.exercise_id!); }}>Abrir no Laboratório</button>}
                      </li>
                    ))}
                  </ul>
                </section>
                <section>
                  <h3>Pausas</h3>
                  {data.pauses.length === 0 && <p className="st-empty">Sem pausas.</p>}
                  <ul className="st-list">
                    {data.pauses.map((p) => (
                      <li key={p.from}><span>{hour(p.from)} – {p.to ? hour(p.to) : 'fim'}</span>{p.to && <b>{clock(p.to - p.from)}</b>}</li>
                    ))}
                  </ul>
                </section>
                <section>
                  <h3>Linha do tempo</h3>
                  <ol className="st-timeline">
                    {data.timeline.map((e, i) => (
                      <li key={i}><time>{hour(e.at)}</time><span>{TIMELINE[e.kind] ? `${TIMELINE[e.kind]}: ${e.text}` : e.text}</span>{e.score !== null && <b>{grade(e.score)}</b>}</li>
                    ))}
                  </ol>
                </section>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const TIMELINE: Record<string, string> = {
  exercise_started: 'Exercício iniciado',
  exercise_done: 'Exercício respondido',
  lab_started: 'Laboratório iniciado',
  lab_submitted: 'Código enviado',
  lab_graded: 'Correção recebida',
};
