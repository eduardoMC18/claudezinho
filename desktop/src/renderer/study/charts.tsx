/** Gráficos do painel: anel de progresso, hastes de horas e área suave das notas. */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { DayPoint } from './api';
import { axisLabel, bucketize, fullDate, periodLabel, type Bucket, type Unit } from './buckets';
import { grade } from './SessionDetail';
import { count, duration } from './visibility';

const H = 176, LEFT = 38, RIGHT = 10, TOP = 26, BOTTOM = 24;
const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MAX_LEGEND = 6;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(420);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.floor(e.contentRect.width))));
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

interface Frame { w: number; step: number; x(i: number): number; y(v: number): number }

function frame(w: number, n: number, max: number): Frame {
  const step = (w - LEFT - RIGHT) / Math.max(n, 1);
  return { w, step, x: (i) => LEFT + step * (i + 0.5), y: (v) => TOP + (H - TOP - BOTTOM) * (1 - v / max) };
}

const isCurrent = (b: Bucket, today: string) => b.date <= today && today <= b.end;

function Axis({ f, items, unit, today }: { f: Frame; items: Bucket[]; unit: Unit; today: string }) {
  const room = unit === 'day' ? 44 : 56;
  const every = Math.max(1, Math.ceil(items.length / Math.max(1, Math.floor((f.w - LEFT) / room))));
  const text = (b: Bucket) => {
    if (unit !== 'day') return axisLabel(b.date, unit);
    if (b.date === today) return 'Hoje';
    return items.length <= 7 ? WEEK[new Date(b.date + 'T12:00').getDay()] : axisLabel(b.date, unit);
  };
  return (
    <g className="st-axis">
      {items.map((b, i) => ((items.length - 1 - i) % every === 0
        ? <text key={b.date} x={f.x(i)} y={H - 6} textAnchor="middle" className={isCurrent(b, today) ? 'today' : undefined}>{text(b)}</text>
        : null))}
    </g>
  );
}

/**
 * Faixa invisível por ponto: alvo de mouse maior que a marca. No teclado o gráfico é UMA parada de Tab;
 * as setas (e Home/End) andam entre os pontos com dados.
 */
function Hits({ f, items, enabled, onPick, label }: { f: Frame; items: Bucket[]; enabled(b: Bucket): boolean; onPick(date: string | null): void; label(b: Bucket): string }) {
  const [cursor, setCursor] = useState<string | null>(null);
  const live = items.filter(enabled).map((b) => b.date);
  const stop = cursor && live.includes(cursor) ? cursor : live[live.length - 1];
  const key = (e: KeyboardEvent<SVGRectElement>, date: string) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(date); return; }
    const at = live.indexOf(date);
    const to = e.key === 'ArrowLeft' ? at - 1 : e.key === 'ArrowRight' ? at + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? live.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = live[Math.min(Math.max(to, 0), live.length - 1)];
    setCursor(next);
    e.currentTarget.parentElement?.querySelector<SVGRectElement>(`[data-day="${next}"]`)?.focus();
  };
  return (
    <g>
      {items.map((b, i) => (
        <rect key={b.date} className="st-hit" x={f.x(i) - f.step / 2} y={0} width={f.step} height={H - BOTTOM}
          tabIndex={b.date === stop ? 0 : -1} role="img" aria-label={label(b)} data-day={b.date}
          onMouseEnter={() => onPick(b.date)} onMouseLeave={() => onPick(null)} onBlur={() => onPick(null)} onClick={() => onPick(b.date)}
          onFocus={() => { setCursor(b.date); onPick(b.date); }} onKeyDown={(e) => key(e, b.date)} />
      ))}
    </g>
  );
}

function Pill({ x, y, w, text }: { x: number; y: number; w: number; text: string }) {
  const width = text.length * 6.6 + 18;
  const left = Math.max(Math.min(x - width / 2, w - width - 1), 1);
  return (
    <g className="st-pill">
      <rect x={left} y={y} width={width} height={20} rx={10} />
      <text x={left + width / 2} y={y + 14} textAnchor="middle">{text}</text>
    </g>
  );
}

/** Anel: arco cheio = parte feita; pontos discretos = o que falta. `ratio` null = sem dados. */
export function Ring({ ratio, value, caption }: { ratio: number | null; value: string; caption: string }) {
  const R = 70, C = 90, p = Math.min(Math.max(ratio ?? 0, 0), 1);
  const at = (t: number) => { const a = t * 2 * Math.PI - Math.PI / 2; return [C + R * Math.cos(a), C + R * Math.sin(a)]; };
  const length = 2 * Math.PI * R;
  const dots = ratio === null ? [] : Array.from({ length: 26 }, (_, i) => (i + 0.5) / 26).filter((t) => t > p + 0.025 && t < 0.985);
  const end = at(p);
  return (
    <svg className="st-ring" viewBox="0 0 180 180" role="img" aria-label={`${value}: ${caption}`}>
      <circle className="halo" cx={C} cy={C} r={88} />
      {p > 0 && (
        <g transform={`rotate(-90 ${C} ${C})`}>
          <circle className="soft" cx={C} cy={C} r={R} strokeDasharray={`${p * length} ${length}`} />
          <circle className="arc" cx={C} cy={C} r={R + 4} strokeDasharray={`${p * 2 * Math.PI * (R + 4)} 999`} />
        </g>
      )}
      {dots.map((t) => { const [x, y] = at(t); return <circle key={t} className="rest" cx={x} cy={y} r={3} />; })}
      {p > 0 && <circle className="tip-dot" cx={end[0]} cy={end[1]} r={5} />}
      <text className="value" x={C} y={C + 6} textAnchor="middle">{value}</text>
      <text className="caption" x={C} y={C + 28} textAnchor="middle">{caption}</text>
    </svg>
  );
}

const short = (seconds: number) => {
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`;
};

export function HoursChart({ series, today }: { series: DayPoint[]; today: string }) {
  const { ref, w } = useWidth();
  const [hover, setHover] = useState<string | null>(null);
  const { unit, buckets } = bucketize(series);
  const best = buckets.reduce((b, d, i) => (d.seconds > buckets[b].seconds ? i : b), 0);
  const max = Math.max(buckets[best]?.seconds ?? 0, 600);
  const f = frame(w, buckets.length, max);
  const bar = Math.max(2, Math.min(5, f.step / 3));
  const track = Math.max(bar, Math.min(18, f.step - 3));
  const label = (b: Bucket) => `${periodLabel(b.date, unit)}: ${duration(b.seconds)}`;
  const hovered = buckets.findIndex((b) => b.date === hover);
  const shown = hovered >= 0 ? hovered : buckets[best]?.seconds ? best : -1;
  return (
    <div className="st-chart" data-chart="hours" data-unit={unit} ref={ref}>
      <svg width={w} height={H} role="group" aria-label="Horas estudadas (setas percorrem o gráfico)">
        <g className="st-axis" data-scale>
          <text x={LEFT - 6} y={f.y(max) + 3.5} textAnchor="end">{short(max)}</text>
          <text x={LEFT - 6} y={f.y(0) + 3.5} textAnchor="end">0</text>
        </g>
        {buckets.map((p, i) => {
          const base = f.y(0), y = p.seconds ? Math.min(f.y(p.seconds), base - 4) : base;
          const kind = isCurrent(p, today) ? ' today' : i === best ? ' best' : '';
          return (
            <g key={p.date}>
              <rect className="st-track" x={f.x(i) - track / 2} y={TOP - 4} width={track} height={base - TOP + 6} rx={track / 2} />
              {p.seconds > 0 && (
                <g className={'st-stem' + kind + (hovered === i ? ' hover' : '')} data-bar={p.date}>
                  <line x1={f.x(i)} x2={f.x(i)} y1={base - 2} y2={y} strokeWidth={bar} />
                  <circle cx={f.x(i)} cy={y} r={Math.min(5, Math.max(3, track / 3))} />
                </g>
              )}
            </g>
          );
        })}
        {shown >= 0 && <Pill x={f.x(shown)} y={0} w={w} text={hovered < 0 ? duration(buckets[shown].seconds) : label(buckets[shown])} />}
        <Axis f={f} items={buckets} unit={unit} today={today} />
        <Hits f={f} items={buckets} enabled={(b) => b.seconds > 0} onPick={setHover} label={label} />
      </svg>
    </div>
  );
}

/** Curva suave sem passar dos valores (controles na horizontal). */
function smooth(points: Array<[number, number]>): string {
  return points.map(([x, y], i) => {
    if (!i) return `M${x} ${y}`;
    const [px, py] = points[i - 1], mid = (px + x) / 2;
    return `C${mid} ${py} ${mid} ${y} ${x} ${y}`;
  }).join('');
}

const UNIT_WORD: Record<Unit, string> = { day: 'um dia', week: 'uma semana', month: 'um mês', year: 'um ano' };

const localDay = (epoch: number) => {
  const d = new Date(epoch * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function GradesChart({ series, today, onOpen }: { series: DayPoint[]; today: string; onOpen(sessionId: string): void }) {
  const { ref, w } = useWidth();
  const [hover, setHover] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null); // por data, não por posição: o período pode mudar
  const { unit, buckets } = bucketize(series);
  const f = frame(w, buckets.length, 10);
  const label = (b: Bucket) => (b.grades.length
    ? `${periodLabel(b.date, unit)}: média ${grade(b.average)}`
    : `${periodLabel(b.date, unit)}: sem sessões`);
  const line = buckets.flatMap((p, i): Array<[number, number]> => (p.average === null ? [] : [[f.x(i), f.y(p.average)]]));
  const last = [...buckets].reverse().find((b) => b.average !== null);
  const hovered = buckets.findIndex((b) => b.date === hover);
  const chosen = buckets.find((b) => b.date === picked && b.grades.length);
  const low = (n: number) => (n < 5 ? ' low' : '');
  return (
    <div className="st-chart" data-chart="grades" data-unit={unit} ref={ref}>
      <svg width={w} height={H} role="group" aria-label="Notas das sessões (setas percorrem o gráfico)">
        <defs>
          <linearGradient id="st-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="st-fade-top" /><stop offset="1" className="st-fade-bottom" /></linearGradient>
        </defs>
        <g className="st-axis">
          {[0, 5, 10].map((t) => <text key={t} x={LEFT - 8} y={f.y(t) + 3.5} textAnchor="end">{t}</text>)}
        </g>
        {line.length > 1 && (
          <>
            <path d={`${smooth(line)}V${f.y(0)}H${line[0][0]}Z`} fill="url(#st-fade)" />
            <path className="st-line" d={smooth(line)} />
          </>
        )}
        {hovered >= 0 && <line className="st-cursor" x1={f.x(hovered)} x2={f.x(hovered)} y1={TOP} y2={f.y(0)} />}
        {buckets.map((p, i) => {
          if (p.average === null) return null;
          const end = p === last;
          // por dia, um ponto por sessão; agrupado, um ponto na média
          const dots = unit === 'day' ? p.grades.map((g) => ({ id: g.session_id, v: g.score })) : [{ id: p.grades[0].session_id, v: p.average }];
          return (
            <g key={p.date}>
              {dots.map((d) => <circle key={d.id} className={'st-dot' + low(d.v)} data-dot={d.id} cx={f.x(i)} cy={f.y(d.v)} r={end ? 5 : unit === 'day' && buckets.length <= 31 ? 4 : 3} />)}
              {end && hovered < 0 && (
                <text className={'st-last' + low(p.average)} x={Math.min(f.x(i), w - 12)} y={f.y(p.average) - 10} textAnchor="middle">{grade(p.average)}</text>
              )}
            </g>
          );
        })}
        {hovered >= 0 && <Pill x={f.x(hovered)} y={0} w={w} text={label(buckets[hovered])} />}
        <Axis f={f} items={buckets} unit={unit} today={today} />
        <Hits f={f} items={buckets} enabled={(b) => b.grades.length > 0} label={label}
          onPick={(date) => { setHover(date); if (date && buckets.some((b) => b.date === date && b.grades.length)) setPicked(date); }} />
      </svg>
      <div className="st-legend">
        {!line.length && <span>Finalize uma sessão para ver as notas.</span>}
        {line.length > 0 && !chosen && <span>Passe sobre {UNIT_WORD[unit]} para abrir a sessão</span>}
        {chosen?.grades.slice(-MAX_LEGEND).map((g) => (
          <button key={g.session_id} data-legend={localDay(g.at)} onClick={() => onOpen(g.session_id)}>
            {fullDate(localDay(g.at))} · {g.name || 'Sessão'}: {grade(g.score)}
          </button>
        ))}
        {chosen && chosen.grades.length > MAX_LEGEND && (
          <span>+ {count(chosen.grades.length - MAX_LEGEND, 'sessão', 'sessões')} no histórico</span>
        )}
      </div>
    </div>
  );
}
