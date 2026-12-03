/** Dois gráficos em SVG com o mesmo eixo de dias: horas (colunas) e notas (pontos + média diária). */
import { useEffect, useRef, useState } from 'react';
import type { DayPoint } from './api';
import { duration } from './visibility';
import { grade } from './SessionDetail';

const H = 170, LEFT = 34, RIGHT = 8, TOP = 8, BOTTOM = 22;
const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(480);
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

function Axes({ f, series, ticks, format, today }: { f: Frame; series: DayPoint[]; ticks: number[]; format(v: number): string; today: string }) {
  const every = Math.max(1, Math.ceil(series.length / Math.max(1, Math.floor((f.w - LEFT) / 46))));
  return (
    <g className="st-axis">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={LEFT} x2={f.w - RIGHT} y1={f.y(t)} y2={f.y(t)} />
          <text x={LEFT - 6} y={f.y(t) + 3.5} textAnchor="end">{format(t)}</text>
        </g>
      ))}
      {series.map((d, i) => ((series.length - 1 - i) % every === 0 ? (
        <text key={d.date} x={f.x(i)} y={H - 6} textAnchor="middle" className={d.date === today ? 'today' : undefined}>
          {d.date === today ? 'hoje' : dayLabel(d.date)}
        </text>
      ) : null))}
    </g>
  );
}

/** Faixa invisível por dia: alvo de mouse e teclado maior que a marca. */
function Hits({ f, series, onPick, label }: { f: Frame; series: DayPoint[]; onPick(i: number | null): void; label(d: DayPoint): string }) {
  return (
    <>
      {series.map((d, i) => (
        <rect key={d.date} className="st-hit" x={f.x(i) - f.step / 2} y={TOP} width={f.step} height={H - TOP - BOTTOM}
          tabIndex={d.seconds || d.grades.length ? 0 : -1} aria-label={label(d)} data-day={d.date}
          onMouseEnter={() => onPick(i)} onMouseLeave={() => onPick(null)} onFocus={() => onPick(i)} onBlur={() => onPick(null)} onClick={() => onPick(i)} />
      ))}
    </>
  );
}

export function HoursChart({ series, today }: { series: DayPoint[]; today: string }) {
  const { ref, w } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const top = Math.max(...series.map((d) => d.seconds / 3600), 0);
  // em períodos curtos de estudo o eixo desce para frações de hora
  const max = top <= 0.5 ? 0.5 : top <= 1 ? 1 : Math.ceil(top / 2) * 2;
  const f = frame(w, series.length, max);
  const bar = Math.max(1.5, Math.min(26, f.step - 2));
  const label = (d: DayPoint) => `${dayLabel(d.date)}: ${duration(d.seconds)}`;
  const d = hover !== null ? series[hover] : null;
  return (
    <figure className="st-chart" data-chart="hours">
      <figcaption>Horas estudadas por dia<span data-readout>{d ? label(d) : ''}</span></figcaption>
      <div ref={ref}>
        <svg width={w} height={H} role="img" aria-label="Horas estudadas por dia">
          <Axes f={f} series={series} today={today} ticks={[0, max / 2, max]} format={(v) => `${String(Math.round(v * 100) / 100).replace('.', ',')}h`} />
          {series.map((p, i) => {
            if (!p.seconds) return null;
            const y = f.y(p.seconds / 3600), base = f.y(0), h = Math.max(base - y, 1.5), r = Math.min(4, bar / 2, h);
            const x = f.x(i) - bar / 2;
            return <path key={p.date} className={'st-bar' + (p.date === today ? ' today' : '') + (hover === i ? ' hover' : '')} data-bar={p.date}
              d={`M${x} ${base}V${base - h + r}Q${x} ${base - h} ${x + r} ${base - h}H${x + bar - r}Q${x + bar} ${base - h} ${x + bar} ${base - h + r}V${base}Z`} />;
          })}
          <Hits f={f} series={series} onPick={setHover} label={label} />
        </svg>
      </div>
    </figure>
  );
}

export function GradesChart({ series, today, onOpen }: { series: DayPoint[]; today: string; onOpen(sessionId: string): void }) {
  const { ref, w } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const f = frame(w, series.length, 10);
  const label = (d: DayPoint) => (d.grades.length
    ? `${dayLabel(d.date)}: média ${grade(d.average)} · notas ${d.grades.map((g) => grade(g.score)).join(', ')}`
    : `${dayLabel(d.date)}: sem sessões avaliadas`);
  const d = hover !== null ? series[hover] : null;
  const chosen = picked !== null ? series[picked] : null;
  const half = Math.max(3, Math.min(11, f.step / 2 - 1));
  return (
    <figure className="st-chart" data-chart="grades">
      <figcaption>Notas por dia<span data-readout>{d ? label(d) : ''}</span></figcaption>
      <div ref={ref}>
        <svg width={w} height={H} role="img" aria-label="Notas das sessões por dia">
          <Axes f={f} series={series} today={today} ticks={[0, 5, 10]} format={String} />
          {series.map((p, i) => p.average === null ? null : (
            <g key={p.date}>
              <line className="st-avg" x1={f.x(i) - half} x2={f.x(i) + half} y1={f.y(p.average)} y2={f.y(p.average)} />
              {p.grades.map((g) => <circle key={g.session_id} className="st-dot" data-dot={g.session_id} cx={f.x(i)} cy={f.y(g.score)} r={4} />)}
            </g>
          ))}
          <Hits f={f} series={series} label={label} onPick={(i) => { setHover(i); if (i !== null && series[i].grades.length) setPicked(i); }} />
        </svg>
      </div>
      <div className="st-legend">
        <span><i className="dot" /> sessão</span><span><i className="avg" /> média do dia</span>
        {chosen && chosen.grades.length > 0 && chosen.grades.map((g) => (
          <button key={g.session_id} onClick={() => onOpen(g.session_id)}>{dayLabel(chosen.date)} · {g.name || 'Sessão'}: {grade(g.score)}</button>
        ))}
      </div>
    </figure>
  );
}
