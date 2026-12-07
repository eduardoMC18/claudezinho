/** Agrupamento (puro) da série diária: períodos longos viram semanas, meses ou anos. Testado em tools/study.test.mjs. */
import type { DayPoint } from './api';

export type Unit = 'day' | 'week' | 'month' | 'year';
/** `date` = primeiro dia do grupo presente na série; `end` = último. */
export interface Bucket extends DayPoint { end: string }

/** Até aqui, um ponto por dia (cobre "90 dias"). */
const MAX_DAYS = 92;
const MAX_GROUPS = 60;

function weekStart(iso: string): string {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const KEY: Record<Exclude<Unit, 'day'>, (iso: string) => string> = {
  week: weekStart,
  month: (iso) => iso.slice(0, 7),
  year: (iso) => iso.slice(0, 4),
};

function group(series: DayPoint[], key: (iso: string) => string): Bucket[] {
  const out = new Map<string, Bucket>();
  for (const d of series) {
    const k = key(d.date);
    const b = out.get(k);
    if (!b) out.set(k, { ...d, grades: [...d.grades], end: d.date });
    else {
      b.end = d.date;
      b.seconds += d.seconds;
      b.grades.push(...d.grades);
    }
  }
  for (const b of out.values()) {
    b.average = b.grades.length ? Math.round((10 * b.grades.reduce((n, g) => n + g.score, 0)) / b.grades.length) / 10 : null;
  }
  return [...out.values()];
}

export function bucketize(series: DayPoint[]): { unit: Unit; buckets: Bucket[] } {
  if (series.length <= MAX_DAYS) return { unit: 'day', buckets: series.map((d) => ({ ...d, end: d.date })) };
  for (const unit of ['week', 'month'] as const) {
    const buckets = group(series, KEY[unit]);
    if (buckets.length <= MAX_GROUPS) return { unit, buckets };
  }
  return { unit: 'year', buckets: group(series, KEY.year) };
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const fullDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Rótulo completo (dica, legenda, leitor de tela): sempre com o ano. */
export function periodLabel(iso: string, unit: Unit): string {
  if (unit === 'year') return iso.slice(0, 4);
  if (unit === 'month') return `${MONTHS[Number(iso.slice(5, 7)) - 1]}/${iso.slice(0, 4)}`;
  return unit === 'week' ? `semana de ${fullDate(iso)}` : fullDate(iso);
}

/** Rótulo curto do eixo. */
export function axisLabel(iso: string, unit: Unit): string {
  if (unit === 'year') return iso.slice(0, 4);
  if (unit === 'month') return `${MONTHS[Number(iso.slice(5, 7)) - 1]}/${iso.slice(2, 4)}`;
  const short = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  return unit === 'week' ? `${short}/${iso.slice(2, 4)}` : short;
}
