/** Ilha global da sessão: compacta no topo, expande ao clicar. */
import { useEffect, useState } from 'react';
import type { StudyApi } from './useStudy';
import { clock } from './visibility';

export function DynamicIsland({ study, finishing }: { study: StudyApi; finishing: boolean }) {
  const [open, setOpen] = useState(false);
  const s = study.active;
  useEffect(() => { if (!s) setOpen(false); }, [s?.id]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  if (finishing) {
    return (
      <div className="island done" data-island="completed" role="status">
        <span className="island-check" aria-hidden>✓</span> Sessão concluída
      </div>
    );
  }
  if (!s) return null;
  const paused = s.status === 'paused';
  const progress = Math.min(1, study.elapsed / s.planned_seconds);
  const title = s.name || s.subject || 'Sessão de estudo';

  return (
    <div className={'island' + (open ? ' open' : '') + (paused ? ' paused' : '')} data-island={s.status} data-open={open ? '1' : '0'}>
      <button className="island-pill" aria-expanded={open} aria-label={`${paused ? 'Sessão pausada' : 'Sessão em andamento'}: faltam ${clock(study.remaining)}`}
        onClick={() => setOpen(!open)}>
        <span className="island-dot" aria-hidden />
        <b className="island-time">{clock(study.remaining)}</b>
        {paused && <span className="island-word">Pausada</span>}
        <span className="island-bar" aria-hidden><i style={{ width: `${progress * 100}%` }} /></span>
      </button>
      {open && (
        <div className="island-body">
          <div className="island-title">{title}</div>
          <div className="island-state">
            {paused ? (s.pause_reason === 'recovery' ? 'Pausada: o app ficou fechado ou sem resposta' : 'Pausada') : 'Em andamento'}
          </div>
          <dl>
            <div><dt>Decorrido</dt><dd>{clock(study.elapsed)}</dd></div>
            <div><dt>Restante</dt><dd>{clock(study.remaining)}</dd></div>
            <div><dt>Planejado</dt><dd>{clock(s.planned_seconds)}</dd></div>
            <div><dt>Progresso</dt><dd>{Math.round(progress * 100)}%</dd></div>
            <div><dt>Páginas</dt><dd data-field="pages">{s.pages_viewed}</dd></div>
            <div><dt>Exercícios</dt><dd data-field="exercises">{s.exercises_done}</dd></div>
          </dl>
          <div className="island-actions">
            <button data-action="island-toggle" onClick={() => void (paused ? study.resume() : study.pause())}>{paused ? 'Retomar' : 'Pausar'}</button>
            <button data-action="island-finish" className="end" onClick={() => void study.finish()}>Finalizar sessão</button>
          </div>
          {study.error && <div className="island-error" role="alert">{study.error}</div>}
        </div>
      )}
    </div>
  );
}
