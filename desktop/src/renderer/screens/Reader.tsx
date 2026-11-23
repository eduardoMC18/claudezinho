import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { canvas, workspace, type CanvasOpen, type CanvasStatus, type DocumentInfo, type SlotId } from '../api';
import type { ChatApi } from '../chat/useChat';
import { GlassButton } from '../ui/GlassButton';
import { ChatPanel, type CiteTarget } from './ChatPanel';
import { ViewerPane, type ViewerPaneHandle } from './ViewerPane';

type Slots = Record<SlotId, DocumentInfo | null>;
const EMPTY: Slots = { A: null, B: null };
/** Abaixo desta largura da área do Leitor, o chat deixa de ficar encaixado e vira painel sobreposto. */
const NARROW_W = 1040;
/** Largura do chat encaixado: limites e preferência do usuário (px). Sem preferência vale o padrão do CSS (28%, 340–460). */
const CHAT_MIN = 300;
const CHAT_MAX = 760;
const PDF_MIN = 420; // os PDFs nunca ficam menores que isto por causa do chat
const CHAT_KEY = 'estudotron.chatw';
const B_KEY = 'estudotron.showb';

function readStore(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeStore(key: string, value: string | null): void {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* armazenamento indisponível */ }
}

/** Leitor de PDFs: dois visualizadores independentes lado a lado, divisor ajustável, chat à direita. */
export function Reader({ chat, pending, onPendingDone, onOpenSettings }: { chat: ChatApi; pending: CiteTarget | null; onPendingDone(): void; onOpenSettings(): void }) {
  const [slots, setSlots] = useState<Slots>(EMPTY);
  const [errors, setErrors] = useState<Record<SlotId, string | null>>({ A: null, B: null });
  const [ratio, setRatio] = useState(0.5);
  // null = automático (encaixado e aberto em área larga; fechado em área estreita); true/false = escolha do usuário
  const [chatPref, setChatPref] = useState<boolean | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [chatW, setChatW] = useState<number | null>(() => {
    const n = parseInt(readStore(CHAT_KEY) ?? '', 10);
    return Number.isFinite(n) ? Math.min(CHAT_MAX, Math.max(CHAT_MIN, n)) : null;
  });
  const [showB, setShowB] = useState(() => readStore(B_KEY) !== '0'); // o PDF 2 pode ser tirado da tela e recolocado
  const [jumpB, setJumpB] = useState<number | null>(null);
  const readerRef = useRef<HTMLDivElement>(null);
  const pdfs = useRef<HTMLDivElement>(null);
  const showChat = chatPref ?? !narrow;

  useEffect(() => {
    const el = readerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < NARROW_W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [canvasStatus, setCanvasStatus] = useState<CanvasStatus | null>(null);
  useEffect(() => {
    let alive = true;
    canvas.status().then((s) => { if (alive) setCanvasStatus(s); }).catch(() => { if (alive) setCanvasStatus({ connected: false, base_url: null, user_name: null, auto_refresh: true }); });
    return () => { alive = false; };
  }, []);
  const paneA = useRef<ViewerPaneHandle>(null);
  const paneB = useRef<ViewerPaneHandle>(null);

  const toggleB = useCallback((on: boolean) => { setShowB(on); writeStore(B_KEY, on ? '1' : '0'); }, []);

  const setErr = (slot: SlotId, msg: string | null) => setErrors((e) => ({ ...e, [slot]: msg }));

  // restaura a sessão (os PDFs que estavam carregados)
  useEffect(() => {
    let alive = true;
    workspace.get()
      .then((w) => { if (alive) { setSlots({ A: w.slots.A ?? null, B: w.slots.B ?? null }); setLoaded(true); } })
      .catch((e: Error) => { if (alive) { setErr('A', `Não foi possível carregar a sessão: ${e.message}`); setLoaded(true); } });
    return () => { alive = false; };
  }, []);

  // enquanto há documento sendo indexado, atualiza o progresso
  const processing = (['A', 'B'] as SlotId[]).filter((s) => slots[s]?.status === 'processing').map((s) => slots[s]!.id).join(',');
  useEffect(() => {
    if (!processing) return;
    const t = window.setInterval(async () => {
      for (const id of processing.split(',')) {
        try {
          const d = await workspace.document(id);
          setSlots((s) => (s[d.slot]?.id === d.id ? { ...s, [d.slot]: d } : s));
        } catch { /* o documento pode ter sido substituído */ }
      }
    }, 700);
    return () => window.clearInterval(t);
  }, [processing]);

  const setPath = useCallback(async (slot: SlotId, path: string) => {
    setErr(slot, null);
    try {
      const doc = await workspace.setSlot(slot, path);
      setSlots((s) => ({ ...s, [slot]: doc }));
      setWarning(null);
    } catch (e) {
      setErr(slot, (e as Error).message);
    }
  }, []);

  const pick = useCallback(async (slot: SlotId) => {
    if (slot === 'B') toggleB(true); // carregar o PDF 2 traz o painel de volta
    const path = await window.estudo.pickPdf();
    if (path) await setPath(slot, path);
  }, [setPath, toggleB]);

  /** PDF do Canvas num painel: só aquele painel muda; o outro continua como está. */
  const openCanvas = useCallback(async (slot: SlotId, req: CanvasOpen) => {
    setErr(slot, null);
    if (slot === 'B') toggleB(true);
    const doc = await canvas.openInSlot(slot, req); // erros sobem para a biblioteca mostrar na lista
    setSlots((s) => ({ ...s, [slot]: doc }));
    setWarning(null);
  }, []);

  const reload = useCallback(async (slot: SlotId) => {
    const id = slots[slot]?.id;
    if (!id) return;
    try {
      const d = await workspace.document(id);
      setSlots((s) => (s[slot]?.id === d.id ? { ...s, [slot]: d } : s));
    } catch { /* o documento pode ter sido substituído */ }
  }, [slots]);

  const clear = useCallback(async (slot: SlotId) => {
    setErr(slot, null);
    try {
      await workspace.clearSlot(slot);
      setSlots((s) => ({ ...s, [slot]: null }));
    } catch (e) {
      setErr(slot, (e as Error).message);
    }
  }, []);

  // gancho de teste: o autoteste carrega arquivos pelo mesmo caminho do seletor/arrastar
  useEffect(() => {
    (window as unknown as { __reader?: unknown }).__reader = { setPath, clear, openCanvas };
    return () => { delete (window as unknown as { __reader?: unknown }).__reader; };
  }, [setPath, clear, openCanvas]);

  /** Clique numa citação: leva o PDF à página; avisa se o documento foi substituído/removido desde a resposta. */
  const onCite = useCallback((t: CiteTarget) => {
    const doc = slots[t.slot];
    const name = t.slot === 'A' ? 'PDF 1' : 'PDF 2';
    if (!doc) { setWarning(`O ${name} foi removido desde esta resposta; a citação não pode ser aberta.`); return; }
    if (t.documentId && t.documentId !== doc.id) {
      setWarning(`O ${name} foi substituído desde esta resposta; a página ${t.page} pode não corresponder ao texto citado.`);
      return;
    }
    setWarning(null);
    if (t.slot === 'B' && !showB) { toggleB(true); setJumpB(t.page); } // painel oculto: reabre e leva à página
    else (t.slot === 'A' ? paneA : paneB).current?.goToPage(t.page);
    if (narrow) setChatPref(false); // painel sobreposto: fecha para mostrar a página citada
  }, [slots, narrow, showB, toggleB]);

  // citação do PDF 2 com o painel oculto: depois de montar e carregar, leva à página
  useEffect(() => {
    if (jumpB == null || !showB) return;
    const t = window.setTimeout(() => { paneB.current?.goToPage(jumpB); setJumpB(null); }, 1400);
    return () => window.clearTimeout(t);
  }, [jumpB, showB]);

  // referência clicada em outra tela (ex.: Exercícios): assim que a sessão carrega, leva o PDF à página
  useEffect(() => {
    if (!pending || !loaded) return;
    onCite(pending);
    onPendingDone();
  }, [pending, loaded, onCite, onPendingDone]);

  // ---- divisor ----
  const dragFrom = (e: PointerEvent<HTMLDivElement>) => {
    const box = pdfs.current!.getBoundingClientRect();
    const move = (ev: globalThis.PointerEvent) => setRatio(Math.min(0.8, Math.max(0.2, (ev.clientX - box.left) / box.width)));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  };
  const keyDivider = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') setRatio((r) => Math.max(0.2, r - 0.02));
    if (e.key === 'ArrowRight') setRatio((r) => Math.min(0.8, r + 0.02));
  };

  // ---- largura do chat (divisor entre os PDFs e o chat) ----
  const maxChat = () => Math.max(CHAT_MIN, Math.min(CHAT_MAX, (readerRef.current?.getBoundingClientRect().width ?? 1200) - PDF_MIN - 12));
  const clampChat = (w: number) => Math.round(Math.min(maxChat(), Math.max(CHAT_MIN, w)));
  const chatWRef = useRef<number | null>(chatW); // último valor pedido (vários eventos podem chegar antes do próximo render)
  const applyChat = (w: number | null) => { chatWRef.current = w; setChatW(w); };
  const currentChatW = () => chatWRef.current ?? document.querySelector<HTMLElement>('.chat')?.getBoundingClientRect().width ?? 380;
  const dragChat = (e: PointerEvent<HTMLDivElement>) => {
    const right = readerRef.current!.getBoundingClientRect().right - 2;
    let last = currentChatW();
    const grab = right - e.clientX - last; // onde, dentro do vão, o usuário pegou: evita um salto ao começar
    const move = (ev: globalThis.PointerEvent) => { last = clampChat(right - ev.clientX - grab); applyChat(last); };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      writeStore(CHAT_KEY, String(Math.round(last)));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  };
  const keyChat = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 60 : 20;
    const delta = e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0; // a borda é do lado esquerdo do chat
    if (!delta) return;
    const w = clampChat(currentChatW() + delta);
    applyChat(w);
    writeStore(CHAT_KEY, String(w));
    e.preventDefault();
  };
  const resetChat = () => { applyChat(null); writeStore(CHAT_KEY, null); };

  const hasDocs = !!(slots.A || slots.B);

  return (
    <>
      <header className="head">
        <h1>Leitor de PDFs</h1>
        <GlassButton className="btn" variant="lens" radius={21} bevel={18} data-load="A" onClick={() => void pick('A')}>Carregar PDF 1</GlassButton>
        <GlassButton className="btn" variant="lens" radius={21} bevel={18} data-load="B" onClick={() => void pick('B')}>Carregar PDF 2</GlassButton>
        <GlassButton className="btn" variant={showB ? 'primary' : 'lens'} radius={21} bevel={18} data-action="toggle-b" aria-pressed={showB}
          title={showB ? 'Ocultar o PDF 2 (o documento continua carregado)' : 'Mostrar o PDF 2'} onClick={() => toggleB(!showB)}>PDF 2</GlassButton>
        <GlassButton className="btn" variant={showChat ? 'primary' : 'lens'} radius={21} bevel={18} data-action="toggle-chat" aria-pressed={showChat}
          onClick={() => setChatPref(!showChat)}>Chat</GlassButton>
      </header>
      <div ref={readerRef} className="reader" data-loaded={loaded ? '1' : '0'} data-chat={showChat ? '1' : '0'} data-layout={narrow ? 'narrow' : 'wide'} data-b={showB ? '1' : '0'}
        style={chatW && !narrow ? ({ '--chat-w': `${chatW}px` } as React.CSSProperties) : undefined}>
        <div
          ref={pdfs}
          className="pdfs"
          style={{ gridTemplateColumns: showB ? `minmax(0, ${ratio}fr) 12px minmax(0, ${1 - ratio}fr)` : 'minmax(0, 1fr)' }}
        >
          <ViewerPane ref={paneA} slot="A" doc={slots.A} error={errors.A} onPick={pick} onPath={setPath} onClear={clear}
            canvasStatus={canvasStatus} onOpenSettings={onOpenSettings} onOpenCanvas={openCanvas} onReload={reload} />
          {showB && (
            <div
              className="divider"
              role="separator"
              aria-orientation="vertical"
              aria-label="Ajustar a largura dos PDFs"
              tabIndex={0}
              onPointerDown={dragFrom}
              onKeyDown={keyDivider}
            />
          )}
          {showB && <ViewerPane ref={paneB} slot="B" doc={slots.B} error={errors.B} onPick={pick} onPath={setPath} onClear={clear}
            canvasStatus={canvasStatus} onOpenSettings={onOpenSettings} onOpenCanvas={openCanvas} onReload={reload} />}
        </div>
        {showChat && !narrow && (
          <div
            className="chat-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label="Ajustar a largura do chat (duplo clique restaura)"
            tabIndex={0}
            data-resize="chat"
            onPointerDown={dragChat}
            onKeyDown={keyChat}
            onDoubleClick={resetChat}
          />
        )}
        {showChat && (
          <ChatPanel chat={chat} hasDocs={hasDocs} warning={warning} onCite={onCite}
            overlay={narrow} onClose={() => setChatPref(false)} />
        )}
      </div>
    </>
  );
}
