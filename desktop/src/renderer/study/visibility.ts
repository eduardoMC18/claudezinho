/** Regras (puras) de quando uma página conta como "em exibição". Testadas em tools/study.test.mjs. */

export const IDLE_LIMIT_MS = 5 * 60 * 1000;

export interface Presence { visible: boolean; focused: boolean; idleMs: number }

/** App em primeiro plano e com sinal recente do usuário. */
export function isAttending(p: Presence): boolean {
  return p.visible && p.focused && p.idleMs < IDLE_LIMIT_MS;
}

export interface Box { top: number; bottom: number }

/** A página está em exibição se metade dela aparece, ou se ela ocupa metade da área do visualizador. */
export function isOnScreen(page: Box, view: Box): boolean {
  const shown = Math.min(page.bottom, view.bottom) - Math.max(page.top, view.top);
  const h = page.bottom - page.top, vh = view.bottom - view.top;
  return shown > 0 && h > 0 && vh > 0 && (shown / h >= 0.5 || shown / vh >= 0.5);
}

export interface Seen { document_id: string; page: number; seconds: number }

/** Soma o tempo por (documento, página): a mesma página nunca entra duas vezes no mesmo instante. */
export function accumulate(acc: Map<string, Seen>, pages: Array<{ document_id: string; page: number }>, seconds: number): void {
  const keys = new Set<string>();
  for (const p of pages) {
    const key = `${p.document_id}|${p.page}`;
    if (keys.has(key)) continue;
    keys.add(key);
    const cur = acc.get(key);
    if (cur) cur.seconds += seconds;
    else acc.set(key, { ...p, seconds });
  }
}

/** Tempo restante: o servidor é a fonte da verdade; aqui só se projeta o intervalo desde a última resposta. */
export function remainingSeconds(planned: number, effective: number, running: boolean, receivedAtMs: number, nowMs: number): number {
  const extra = running ? Math.max(0, (nowMs - receivedAtMs) / 1000) : 0;
  return Math.max(0, planned - effective - extra);
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(r)}` : `${two(m)}:${two(r)}`;
}

export function duration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

/** "1 página", "2 páginas". */
export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
