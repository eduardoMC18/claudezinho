/** Estado global da sessão de estudo: sinal de vida, rastreio de páginas e comandos. Um único uso, no App. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { study, type PageView, type StartBody, type StudySession, type StudyState } from './api';
import { accumulate, isAttending, isOnScreen, remainingSeconds, type Seen } from './visibility';

const BEAT_MS = 5000;
const SAMPLE_MS = 1000;

/** Páginas realmente à vista nos painéis do Leitor (renderizadas, dentro da área e sem nada por cima). */
export function visiblePages(): Array<{ document_id: string; page: number }> {
  const out: Array<{ document_id: string; page: number }> = [];
  for (const pane of document.querySelectorAll<HTMLElement>('[data-pane][data-doc-id]')) {
    const body = pane.querySelector<HTMLElement>('.pane-body');
    if (!body) continue;
    const view = body.getBoundingClientRect();
    for (const el of body.querySelectorAll<HTMLElement>('.pdf-page[data-rendered]')) {
      const r = el.getBoundingClientRect();
      if (!isOnScreen(r, view)) continue;
      // o ponto no meio da parte visível precisa ser da própria página (biblioteca, chat sobreposto e modais cobrem)
      const left = Math.max(r.left, view.left), right = Math.min(r.right, view.right);
      const top = Math.max(r.top, view.top), bottom = Math.min(r.bottom, view.bottom);
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      if (!hit || !el.contains(hit)) continue;
      out.push({ document_id: pane.dataset.docId!, page: Number(el.dataset.page) });
    }
  }
  return out;
}

export interface StudyApi {
  active: StudySession | null;
  /** Sessão recém-encerrada cujo resultado ainda não foi visto. */
  finished: StudySession | null;
  remaining: number;
  elapsed: number;
  minPageSeconds: number;
  error: string | null;
  /** um comando (pausar, retomar, finalizar) está em andamento */
  busy: boolean;
  /** muda quando uma sessão começa, muda de estado ou termina: o painel recarrega */
  version: number;
  start(body: StartBody): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  finish(): Promise<void>;
  dismissResult(): void;
  refresh(): Promise<void>;
}

export function useStudy(): StudyApi {
  const [state, setState] = useState<StudyState>({ active: null, finished: null, min_page_seconds: 10 });
  const [receivedAt, setReceivedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  // separados: um sinal de vida que dá certo não pode apagar o erro de um comando
  const [syncError, setSyncError] = useState<string | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const commanding = useRef(false);
  const [version, setVersion] = useState(0);
  const stateRef = useRef(state);
  const pending = useRef(new Map<string, Seen>());
  const batch = useRef<{ id: string; pages: PageView[] } | null>(null); // reenviado igual até dar certo
  const sending = useRef<Promise<void> | null>(null);
  const lastKey = useRef('');

  const apply = useCallback((next: StudyState) => {
    stateRef.current = next;
    setState(next);
    setReceivedAt(Date.now());
    setNow(Date.now());
    const key = `${next.active?.id}:${next.active?.status}:${next.finished?.id}`;
    if (key !== lastKey.current) { lastKey.current = key; setVersion((v) => v + 1); }
  }, []);

  const beat = useCallback((): Promise<void> => {
    if (sending.current) return sending.current;
    const run = (async () => {
      if (!batch.current && pending.current.size) {
        batch.current = { id: crypto.randomUUID(), pages: [...pending.current.values()] };
        pending.current = new Map();
      }
      try {
        const next = await study.heartbeat(batch.current?.id ?? null, batch.current?.pages ?? []);
        batch.current = null;
        apply(next);
        setSyncError(null);
      } catch (e) {
        setSyncError(`Não foi possível salvar a sessão: ${(e as Error).message}. Tentando de novo…`);
      }
    })().finally(() => { sending.current = null; });
    sending.current = run;
    return run;
  }, [apply]);

  const refresh = useCallback(async () => {
    try { apply(await study.state()); setSyncError(null); } catch (e) { setSyncError((e as Error).message); }
  }, [apply]);
  useEffect(() => { void refresh(); }, [refresh]);

  const activeId = state.active?.id;
  const running = state.active?.status === 'running';
  useEffect(() => { setCommandError(null); }, [activeId]);

  useEffect(() => {
    if (!activeId) { pending.current.clear(); batch.current = null; return; }
    const t = window.setInterval(() => void beat(), BEAT_MS);
    return () => window.clearInterval(t);
  }, [activeId, beat]);

  // amostragem das páginas à vista (só rodando)
  useEffect(() => {
    if (!running) return;
    let last = Date.now();
    let input = Date.now();
    const touch = () => { input = Date.now(); };
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
    events.forEach((n) => window.addEventListener(n, touch, { passive: true, capture: true }));
    const t = window.setInterval(() => {
      const at = Date.now();
      const seconds = Math.min((at - last) / 1000, 2);
      last = at;
      setNow(at);
      if (isAttending({ visible: document.visibilityState === 'visible', focused: document.hasFocus(), idleMs: at - input })) {
        accumulate(pending.current, visiblePages(), seconds);
      }
    }, SAMPLE_MS);
    return () => {
      window.clearInterval(t);
      events.forEach((n) => window.removeEventListener(n, touch, { capture: true }));
    };
  }, [running]);

  const active = state.active;
  const remaining = active ? remainingSeconds(active.planned_seconds, active.effective_seconds, !!running, receivedAt, now) : 0;
  // acabou o tempo na tela: pede já a confirmação ao servidor
  useEffect(() => { if (running && remaining <= 0) void beat(); }, [running, remaining <= 0, beat]);

  const command = useCallback(async (verb: string, fn: (id: string) => Promise<unknown>) => {
    const id = stateRef.current.active?.id;
    if (!id || commanding.current) return;
    commanding.current = true;
    setBusy(true);
    setCommandError(null);
    try {
      await sending.current;
      await beat(); // entrega o que foi visto antes de mudar de estado
      await fn(id);
      await refresh();
    } catch (e) {
      setCommandError(`Não foi possível ${verb} a sessão: ${(e as Error).message}`);
      await refresh(); // a sessão pode já ter mudado no servidor
    } finally {
      commanding.current = false;
      setBusy(false);
    }
  }, [beat, refresh]);

  return {
    active,
    finished: state.finished,
    remaining,
    elapsed: active ? active.planned_seconds - remaining : 0,
    minPageSeconds: state.min_page_seconds,
    error: [commandError, syncError].filter(Boolean).join(' · ') || null,
    busy,
    version,
    start: async (body) => { await study.start(body); pending.current.clear(); await refresh(); },
    pause: () => command('pausar', study.pause),
    resume: () => command('retomar', study.resume),
    finish: () => command('finalizar', study.finish),
    dismissResult: () => {
      const id = stateRef.current.finished?.id;
      if (id) void study.seen(id).then(refresh).catch((e: Error) => setCommandError(e.message));
    },
    refresh,
  };
}
