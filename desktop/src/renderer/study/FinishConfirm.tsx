/** Confirmação em linha para encerrar a sessão antes do tempo (painel e ilha). */
import { useEffect, useRef, useState } from 'react';
import type { StudyApi } from './useStudy';
import { clock } from './visibility';

const TIMEOUT_MS = 5000;

export function useFinishConfirm(s: StudyApi) {
  const [asking, setAsking] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const restore = useRef(false);
  const id = s.active?.id;

  /** Volta ao botão "Finalizar" só se o foco ainda estava na confirmação. */
  const cancel = () => {
    restore.current = !!group.current?.contains(document.activeElement);
    setAsking(false);
  };

  useEffect(() => { setAsking(false); }, [id]);
  useEffect(() => {
    if (!asking) return;
    const t = window.setTimeout(cancel, TIMEOUT_MS);
    // na captura: o Esc cancela só a confirmação, sem também fechar a ilha
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    };
    window.addEventListener('keydown', esc, true);
    return () => { window.clearTimeout(t); window.removeEventListener('keydown', esc, true); };
  }, [asking]);

  return {
    asking,
    group,
    cancel,
    reset: () => setAsking(false),
    /** Com o tempo já esgotado não há o que confirmar. */
    request: () => { if (s.remaining > 0) setAsking(true); else void s.finish(); },
    confirm: () => { setAsking(false); void s.finish(); },
    finishRef: (el: HTMLButtonElement | null) => { if (el && restore.current) { restore.current = false; el.focus(); } },
  };
}

export function FinishConfirm({ state, remaining, busy }: { state: ReturnType<typeof useFinishConfirm>; remaining: number; busy: boolean }) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => { keep.current?.focus(); }, []);
  return (
    <div className="st-confirm" role="group" aria-label="Encerrar a sessão antes do tempo?" data-confirm="finish" ref={state.group}>
      <p>Faltam <b>{clock(remaining)}</b></p>
      <div className="st-buttons">
        <button ref={keep} className="keep" data-action="keep-session" onClick={state.cancel}>Continuar</button>
        <button data-action="confirm-finish" disabled={busy} onClick={state.confirm}>Encerrar agora</button>
      </div>
    </div>
  );
}
