/** Gráficos do painel: anel de progresso, hastes de horas por dia e área suave das notas. */
import { useEffect, useRef, useState } from 'react';
import type { DayPoint } from './api';
import { grade } from './SessionDetail';
import { duration } from './visibility';

const H = 176, LEFT = 30, RIGHT = 10, TOP = 26, BOTTOM = 24;
const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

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

function Days({ f, series, today }: { f: Frame; series: DayPoint[]; today: string }) {
  const every = Math.max(1, Math.ceil(series.length / Math.max(1, Math.floor((f.w - LEFT) / 44))));
  const text = (d: DayPoint) => (d.date === today ? 'Hoje' : series.length <= 7 ? WEEK[new Date(d.date + 'T12:00').getDay()] : dayLabel(d.date));
  return (
    <g className="st-axis">
      {series.map((d, i) => ((series.length - 1 - i) % every === 0
        ? <text key={d.date} x={f.x(i)} y={H - 6} textAnchor="middle" className={d.date === today ? 'today' : undefined}>{text(d)}</text>
        : null))}
    </g>
  );
}

/** Faixa invisível por dia: alvo de mouse e teclado maior que a marca. */
function Hits({ f, series, onPick, label }: { f: Frame; series: DayPoint[]; onPick(i: number | null): void; label(d: DayPoint): string }) {
  return (
    <>
      {series.map((d, i) => (
        <rect key={d.date} className="st-hit" x={f.x(i) - f.step / 2} y={0} width={f.step} height={H - BOTTOM}
          tabIndex={d.seconds || d.grades.length ? 0 : -1} aria-label={label(d)} data-day={d.date}
          onMouseEnter={() => onPick(i)} onMouseLeave={() => onPick(null)} onFocus={() => onPick(i)} onBlur={() => onPick(null)} onClick={() => onPick(i)} />
      ))}
    </>
  );
}

function Pill({ x, y, w, text }: { x: number; y: number; w: number; text: string }) {
  const width = text.length * 6.6 + 18;
  const left = Math.min(Math.max(x - width / 2, 1), w - width - 1);
  return (
    <g className="st-pill">
      <rect x={left} y={y} width={width} height={20} rx={10} />
      <text x={left + width / 2} y={y + 14} textAnchor="middle">{text}</text>
    </g>
  );
}

/** Anel: arco cheio = parte feita; pontos = o que falta. */
export function Ring({ ratio, value, caption }: { ratio: number; value: string; caption: string }) {
  const R = 70, C = 90, p = Math.min(Math.max(ratio, 0), 1);
  const at = (t: number) => { const a = t * 2 * Math.PI - Math.PI / 2; return [C + R * Math.cos(a), C + R * Math.sin(a)]; };
  const length = 2 * Math.PI * R;
  const dots = Array.from({ length: 26 }, (_, i) => (i + 0.5) / 26).filter((t) => t > p + 0.025 && t < 0.985);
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
      {dots.map((t) => { const [x, y] = at(t); return <circle key={t} className="rest" cx={x} cy={y} r={4} />; })}
      {p > 0 && <circle className="tip-dot" cx={end[0]} cy={end[1]} r={5} />}
      <text className="value" x={C} y={C + 6} textAnchor="middle">{value}</text>
      <text className="caption" x={C} y={C + 28} textAnchor="middle">{caption}</text>
    </svg>
  );
}

export function HoursChart({ series, today }: { series: DayPoint[]; today: string }) {
  const { ref, w } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const best = series.reduce((b, d, i) => (d.seconds > series[b].seconds ? i : b), 0);
  const max = Math.max(series[best]?.seconds ?? 0, 600);
  const f = frame(w, series.length, max);
  const bar = Math.max(2, Math.min(5, f.step / 3));
  const track = Math.max(bar, Math.min(18, f.step - 3));
  const label = (d: DayPoint) => `${dayLabel(d.date)}: ${duration(d.seconds)}`;
  const shown = hover ?? (series[best]?.seconds ? best : null);
  return (
    <div className="st-chart" data-chart="hours" ref={ref}>
      <svg width={w} height={H} role="img" aria-label="Horas estudadas por dia">
        {series.map((p, i) => {
          const base = f.y(0), y = p.seconds ? Math.min(f.y(p.seconds), base - 4) : base;
          const kind = p.date === today ? ' today' : i === best ? ' best' : '';
          return (
            <g key={p.date}>
              <rect className="st-track" x={f.x(i) - track / 2} y={TOP - 4} width={track} height={base - TOP + 6} rx={track / 2} />
              {p.seconds > 0 && (
                <g className={'st-stem' + kind + (hover === i ? ' hover' : '')} data-bar={p.date}>
                  <line x1={f.x(i)} x2={f.x(i)} y1={base - 2} y2={y} strokeWidth={bar} />
                  <circle cx={f.x(i)} cy={y} r={Math.min(5, Math.max(3, track / 3))} />
                </g>
              )}
            </g>
          );
        })}
        {shown !== null && <Pill x={f.x(shown)} y={0} w={w} text={hover === null ? duration(series[shown].seconds) : label(series[shown])} />}
        <Days f={f} series={series} today={today} />
        <Hits f={f} series={series} onPick={setHover} label={label} />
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

export function GradesChart({ series, today, onOpen }: { series: DayPoint[]; today: string; onOpen(sessionId: string): void }) {
  const { ref, w } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const f = frame(w, series.length, 10);
  const label = (d: DayPoint) => (d.grades.length
    ? `${dayLabel(d.date)}: média ${grade(d.average)}`
    : `${dayLabel(d.date)}: sem sessões`);
  const line = series.flatMap((p, i): Array<[number, number]> => (p.average === null ? [] : [[f.x(i), f.y(p.average)]]));
  const chosen = picked !== null ? series[picked] : null;
  return (
    <div className="st-chart" data-chart="grades" ref={ref}>
      <svg width={w} height={H} role="img" aria-label="Notas das sessões por dia">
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
        {hover !== null && <line className="st-cursor" x1={f.x(hover)} x2={f.x(hover)} y1={TOP} y2={f.y(0)} />}
        {series.map((p, i) => p.grades.map((g) => <circle key={g.session_id} className="st-dot" data-dot={g.session_id} cx={f.x(i)} cy={f.y(g.score)} r={4} />))}
        {hover !== null && <Pill x={f.x(hover)} y={0} w={w} text={label(series[hover])} />}
        <Days f={f} series={series} today={today} />
        <Hits f={f} series={series} label={label} onPick={(i) => { setHover(i); if (i !== null && series[i].grades.length) setPicked(i); }} />
      </svg>
      <div className="st-legend">
        {!line.length && <span>Finalize uma sessão para ver as notas.</span>}
        {chosen?.grades.map((g) => (
          <button key={g.session_id} onClick={() => onOpen(g.session_id)}>{dayLabel(chosen.date)} · {g.name || 'Sessão'}: {grade(g.score)}</button>
        ))}
      </div>
    </div>
  );
}
