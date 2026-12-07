/** Ilha global da sessão: compacta no topo, expande ao clicar. */
import { useEffect, useRef, useState } from 'react';
import { FinishConfirm, useFinishConfirm } from './FinishConfirm';
import type { StudyApi } from './useStudy';
import { clock } from './visibility';

export function DynamicIsland({ study, finishing, screen }: { study: StudyApi; finishing: boolean; screen: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const finish = useFinishConfirm(study);
  const s = study.active;
  useEffect(() => { if (!s) setOpen(false); }, [s?.id]);
  useEffect(() => { setOpen(false); }, [screen]);
  useEffect(() => { if (!open) finish.reset(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', esc);
    window.addEventListener('pointerdown', outside, true);
    return () => { window.removeEventListener('keydown', esc); window.removeEventListener('pointerdown', outside, true); };
  }, [open]);

  if (finishing) {
    const early = study.finished?.status === 'stopped';
    return (
      <div className="island done" data-island={early ? 'stopped' : 'completed'} role="status">
        <span className="island-check" aria-hidden>✓</span> {early ? 'Sessão encerrada' : 'Sessão concluída'}
      </div>
    );
  }
  if (!s) return null;
  const paused = s.status === 'paused';
  const progress = Math.min(1, study.elapsed / s.planned_seconds);
  const title = s.name || s.subject || 'Sessão de estudo';

  return (
    <div ref={root} className={'island' + (open ? ' open' : '') + (paused ? ' paused' : '')} data-island={s.status} data-open={open ? '1' : '0'}>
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
          {finish.asking ? <FinishConfirm state={finish} remaining={study.remaining} busy={study.busy} /> : (
            <div className="island-actions">
              <button className="main-action" data-action="island-toggle" disabled={study.busy} onClick={() => void (paused ? study.resume() : study.pause())}>
                {paused ? 'Retomar' : 'Pausar'}
              </button>
              <button ref={finish.finishRef} data-action="island-finish" disabled={study.busy} onClick={finish.request}>Finalizar sessão</button>
            </div>
          )}
          {study.error && <div className="island-error" role="alert">{study.error}</div>}
        </div>
      )}
    </div>
  );
}
