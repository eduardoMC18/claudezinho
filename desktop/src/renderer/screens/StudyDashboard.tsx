/** Painel de Estudos: nova sessão, progresso, indicadores, gráficos e histórico em cartões. */
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { study, type Dashboard, type StudySession } from '../study/api';
import { bucketize } from '../study/buckets';
import { GradesChart, HoursChart, Ring } from '../study/charts';
import { FinishConfirm, useFinishConfirm } from '../study/FinishConfirm';
import { dateTime, grade, STATUS_LABEL } from '../study/SessionDetail';
import type { StudyApi } from '../study/useStudy';
import { clock, count, duration } from '../study/visibility';
import { GlassButton } from '../ui/GlassButton';
import { GlassPanel } from '../ui/GlassPanel';

const PERIODS: Array<[number, string]> = [[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [0, 'Tudo']];
const MIN = 10, MAX = 480, STEP = 5;
const LAST_KEY = 'estudotron.study.minutes';
const HISTORY_PAGE = 50;
const periodName = (days: number) => (days ? `últimos ${days} dias` : 'todo o período');

const ICONS = {
  timer: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9 2h6" /></>,
  ring: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5h5" /></>,
  check: <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16 9.5" /></>,
  bars: <path d="M6 19v-7M12 19V5M18 19v-9" />,
  wave: <path d="M3 16c3 0 3-8 6-8s3 8 6 8 3-6 6-6" />,
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
};

type CardState = 'loading' | 'error' | 'empty' | 'ready' | 'stale';

function Card({ icon, title, area, state, children }: { icon: keyof typeof ICONS; title: string; area: string; state?: CardState; children: ReactNode }) {
  return (
    // moldura = Film (vidro do motor, recortado pela rolagem da tela); miolo = Solid (conteúdo nítido e opaco)
    <GlassPanel as="section" className={'st-card ' + area} radius={26} bevel={18} data-state={state} aria-busy={state === 'loading' || undefined}>
      <div className="st-inner">
        <header>
          <span className="st-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[icon]}</svg></span>
          <h2>{title}</h2>
        </header>
        {children}
      </div>
    </GlassPanel>
  );
}

const human = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')} min` : ''}`);

function NewSession({ api: s }: { api: StudyApi }) {
  const [minutes, setMinutes] = useState(() => {
    const n = Number(localStorage.getItem(LAST_KEY));
    return n >= MIN && n <= MAX ? n : 50;
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      localStorage.setItem(LAST_KEY, String(minutes));
      await s.start({ planned_minutes: minutes });
    } catch (e) {
      setError((e as Error).message);
      await s.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="st-new" data-form="new-session">
      <output className="st-big" htmlFor="st-minutes">{human(minutes)}</output>
      <input id="st-minutes" className="st-slider" type="range" min={MIN} max={MAX} step={STEP} value={minutes}
        aria-label="Duração da sessão" aria-valuetext={human(minutes)}
        style={{ '--fill': `${(100 * (minutes - MIN)) / (MAX - MIN)}%` } as CSSProperties}
        onChange={(e) => setMinutes(Number(e.target.value))} />
      <div className="st-scale"><span>10 min</span><span>4 h</span><span>8 h</span></div>
      <button className="st-cta" data-action="start-session" disabled={busy} onClick={() => void start()}>Iniciar sessão</button>
      {error && <div className="msg error" role="alert">{error}</div>}
    </div>
  );
}

function ActiveSession({ api: s }: { api: StudyApi }) {
  const a = s.active!;
  const done = s.elapsed / a.planned_seconds;
  const finish = useFinishConfirm(s);
  return (
    <div className="st-new" data-active={a.status}>
      <output className="st-big">{clock(s.remaining)}</output>
      <div className="st-meter"><i style={{ width: `${done * 100}%` }} /></div>
      <p className="st-sub">{STATUS_LABEL[a.status]} · {duration(a.planned_seconds)} planejados · {count(a.pages_viewed, 'página', 'páginas')} · {count(a.exercises_done, 'exercício', 'exercícios')}</p>
      {a.pause_reason === 'recovery' && <p className="st-sub">O tempo com o app fechado ou sem resposta não foi contado.</p>}
      {finish.asking ? <FinishConfirm state={finish} remaining={s.remaining} busy={s.busy} /> : (
        <div className="st-buttons">
          <button className="st-cta" data-action="toggle-session" disabled={s.busy} onClick={() => void (a.status === 'paused' ? s.resume() : s.pause())}>
            {a.status === 'paused' ? 'Retomar' : 'Pausar'}
          </button>
          <button ref={finish.finishRef} className="st-ghost" data-action="finish-session" disabled={s.busy} onClick={finish.request}>Finalizar</button>
        </div>
      )}
    </div>
  );
}

/** Película (Film) com UMA lente (Lens) na opção ativa: o mesmo padrão do item ativo da barra lateral. */
function PeriodPicker({ days, onChange }: { days: number; onChange(days: number): void }) {
  const box = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  // a opção ativa troca de elemento (lente x botão simples): o foco do teclado acompanha depois de renderizar
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    box.current?.querySelector<HTMLElement>(`[data-period="${days}"]`)?.focus();
  }, [days]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const [next] = PERIODS[(PERIODS.findIndex(([n]) => n === days) + step + PERIODS.length) % PERIODS.length];
    refocus.current = true;
    onChange(next);
  };
  return (
    <GlassPanel className="st-period" radius={999} bevel={14}>
      <div ref={box} className="st-period-in" role="radiogroup" aria-label="Período" onKeyDown={key}>
        {PERIODS.map(([n, label]) => days === n ? (
          <GlassButton key={n} variant="lens" radius={999} bevel={12} role="radio" aria-checked tabIndex={0} data-period={n} onClick={() => onChange(n)}>{label}</GlassButton>
        ) : (
          <button key={n} role="radio" aria-checked={false} tabIndex={-1} data-period={n} onClick={() => onChange(n)}>{label}</button>
        ))}
      </div>
    </GlassPanel>
  );
}

function History({ sessions, onOpenSession }: { sessions: StudySession[]; onOpenSession(id: string): void }) {
  const [limit, setLimit] = useState(HISTORY_PAGE);
  return (
    <div className="st-scroll">
      <table className="st-history">
        <thead><tr><th>Início</th><th>Planejado</th><th>Efetivo</th><th>Páginas</th><th>Exercícios</th><th>Nota</th><th>Status</th></tr></thead>
        <tbody>
          {sessions.slice(0, limit).map((x) => (
            // a linha toda é clicável; o botão da primeira célula é o acesso por teclado
            <tr key={x.id} data-session={x.id} onClick={(e) => { e.currentTarget.querySelector('button')?.focus(); onOpenSession(x.id); }}>
              <td><button className="st-link">{dateTime(x.started_at)}</button></td>
              <td>{duration(x.planned_seconds)}</td>
              <td>{duration(x.effective_seconds)}</td>
              <td>{x.pages_viewed}</td>
              <td>{x.exercises_done}</td>
              <td className={x.score === null ? '' : x.score >= 7 ? 'good' : x.score < 5 ? 'low' : ''}>{grade(x.score)}</td>
              <td>{STATUS_LABEL[x.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sessions.length > limit && (
        <button className="st-more" data-action="more-history" onClick={() => setLimit((n) => n + HISTORY_PAGE)}>
          Mostrar mais ({sessions.length - limit} restantes)
        </button>
      )}
    </div>
  );
}

const UNIT_TITLE = { day: 'por dia', week: 'por semana', month: 'por mês', year: 'por ano' } as const;

export function StudyDashboard({ api: s, onOpenSession }: { api: StudyApi; onOpenSession(id: string): void }) {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setTick((n) => n + 1), 30000); return () => window.clearInterval(t); }, []);
  useEffect(() => {
    let alive = true;
    study.dashboard(days).then((d) => { if (alive) { setData(d); setError(null); } }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [days, s.version, tick]);

  const retry = () => { setError(null); setTick((n) => n + 1); };
  const choose = (n: number) => { setError(null); setDays(n); };

  // dados na tela que não correspondem ao pedido (falha, ou outro período ainda carregando)
  const stale = !!data && (!!error || data.days !== days);
  const state = (empty: boolean): CardState => (!data ? (error ? 'error' : 'loading') : stale ? 'stale' : empty ? 'empty' : 'ready');
  const body = (render: (d: Dashboard) => ReactNode) => {
    if (data) return render(data);
    if (!error) return <div className="loading">Carregando…</div>;
    return (
      <div className="st-fail">
        <p>Não foi possível carregar.</p>
        <button data-action="retry" onClick={retry}>Tentar de novo</button>
      </div>
    );
  };

  const finished = data?.sessions.filter((x) => x.status === 'completed' || x.status === 'stopped') ?? [];
  const planned = finished.reduce((n, x) => n + x.planned_seconds, 0);
  const effective = finished.reduce((n, x) => n + x.effective_seconds, 0);
  const ratio = planned ? effective / planned : null;
  const noTime = !data?.series.some((p) => p.seconds > 0);
  const noGrades = !data?.series.some((p) => p.grades.length);
  const unit = bucketize(data?.series ?? []).unit;
  const shownPeriod = data ? periodName(data.days) : '';

  const kpis = (list: Array<[string, string, string]>) => (
    <dl className="st-kpis">
      {list.map(([key, label, value]) => (
        <div key={key} data-kpi={key}><dt>{label}</dt><dd><b>{value}</b></dd></div>
      ))}
    </dl>
  );

  return (
    <>
      <header className="head">
        <h1>Painel de Estudos</h1>
        <PeriodPicker days={days} onChange={choose} />
      </header>
      <div className="screen study" data-screen="study">
        {s.error && <div className="msg error" role="alert">{s.error}</div>}
        {error && data && (
          <div className="st-warn" role="alert" data-warn="stale">
            <span>Não foi possível atualizar: {error}. Os dados abaixo são antigos ({shownPeriod}).</span>
            <button data-action="retry" onClick={retry}>Tentar de novo</button>
          </div>
        )}
        {!error && data && data.days !== days && (
          <div className="st-warn info" role="status">Carregando {periodName(days)}… exibindo ainda {shownPeriod}.</div>
        )}
        <div className="st-grid">
          <Card icon="timer" title={s.active ? 'Sessão atual' : 'Nova sessão'} area="a-new">
            {s.active ? <ActiveSession api={s} /> : <NewSession api={s} />}
          </Card>
          <Card icon="ring" title="Tempo cumprido" area="a-ring" state={state(ratio === null)}>
            {body(() => (
              <>
                <Ring ratio={ratio} value={ratio === null ? '—' : `${Math.round(ratio * 100)}%`}
                  caption={ratio === null ? 'sem sessões' : `${duration(effective)} de ${duration(planned)}`} />
                <p className="st-sub" data-field="period">{ratio === null ? `Nenhuma sessão encerrada (${shownPeriod}).` : `Sessões encerradas: ${shownPeriod}`}</p>
                {ratio !== null && <div className="st-key"><span><i className="done" />Estudado</span><span><i />Restante</span></div>}
              </>
            ))}
          </Card>
          <Card icon="check" title="Resumo" area="a-kpis" state={state(finished.length === 0)}>
            {body((d) => (
              <>
                <section className="st-group now" aria-label="Agora">
                  <h3>Agora</h3>
                  {kpis([
                    ['today', 'Hoje', duration(d.today_seconds)],
                    ['week', 'Semana', duration(d.week_seconds)],
                    ['streak', 'Sequência', count(d.streak, 'dia', 'dias')],
                  ])}
                </section>
                <section className="st-group" aria-label="No período">
                  <h3>No período <span>· {shownPeriod}</span></h3>
                  {kpis([
                    ['completed', 'Concluídas', String(d.completed)],
                    ['stopped', 'Encerradas antes', String(d.stopped)],
                    ['average', 'Nota média', grade(d.average_score)],
                    ['best', 'Melhor nota', grade(d.best_score)],
                  ])}
                  {finished.length === 0 && <p className="st-empty">Nenhuma sessão encerrada neste período.</p>}
                </section>
              </>
            ))}
          </Card>
          <Card icon="bars" title={`Horas ${UNIT_TITLE[unit]}`} area="a-hours" state={state(noTime)}>
            {body((d) => (noTime ? <p className="st-empty">Nenhum tempo registrado neste período.</p> : <HoursChart series={d.series} today={d.today} />))}
          </Card>
          <Card icon="wave" title={`Notas ${UNIT_TITLE[unit]}`} area="a-grades" state={state(noGrades)}>
            {body((d) => (noGrades ? <p className="st-empty">Finalize uma sessão para ver as notas.</p> : <GradesChart series={d.series} today={d.today} onOpen={onOpenSession} />))}
          </Card>
          <Card icon="list" title="Histórico de sessões" area="a-history" state={state(!data?.sessions.length)}>
            {body((d) => (d.sessions.length === 0
              ? <p className="st-empty">Nenhuma sessão neste período.</p>
              : <History key={d.days} sessions={d.sessions} onOpenSession={onOpenSession} />))}
            <p className="st-note">A nota indica atividade registrada; não mede aprendizagem.</p>
          </Card>
        </div>
      </div>
    </>
  );
}
