/** Painel de Estudos: nova sessão, progresso, indicadores, gráficos e histórico em cartões. */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { study, type Dashboard } from '../study/api';
import { GradesChart, HoursChart, Ring } from '../study/charts';
import { dateTime, grade, STATUS_LABEL } from '../study/SessionDetail';
import type { StudyApi } from '../study/useStudy';
import { clock, duration } from '../study/visibility';

const PERIODS: Array<[number, string]> = [[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [0, 'Tudo']];
const MIN = 10, MAX = 480, STEP = 5;
const LAST_KEY = 'estudotron.study.minutes';

const ICONS = {
  timer: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9 2h6" /></>,
  ring: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5h5" /></>,
  check: <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16 9.5" /></>,
  bars: <path d="M6 19v-7M12 19V5M18 19v-9" />,
  wave: <path d="M3 16c3 0 3-8 6-8s3 8 6 8 3-6 6-6" />,
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
};

function Card({ icon, title, area, aside, children }: { icon: keyof typeof ICONS; title: string; area: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className={'st-card ' + area}>
      <div className="st-inner">
        <header>
          <span className="st-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[icon]}</svg></span>
          <h2>{title}</h2>
          {aside}
        </header>
        {children}
      </div>
    </section>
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
  return (
    <div className="st-new" data-active={a.status}>
      <output className="st-big">{clock(s.remaining)}</output>
      <div className="st-meter"><i style={{ width: `${done * 100}%` }} /></div>
      <p className="st-sub">{STATUS_LABEL[a.status]} · {duration(a.planned_seconds)} planejados · {a.pages_viewed} páginas · {a.exercises_done} exercícios</p>
      {a.pause_reason === 'recovery' && <p className="st-sub">O tempo com o app fechado ou sem resposta não foi contado.</p>}
      <div className="st-buttons">
        <button className="st-cta" data-action="toggle-session" onClick={() => void (a.status === 'paused' ? s.resume() : s.pause())}>
          {a.status === 'paused' ? 'Retomar' : 'Pausar'}
        </button>
        <button className="st-ghost" data-action="finish-session" onClick={() => void s.finish()}>Finalizar</button>
      </div>
    </div>
  );
}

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

  const finished = data?.sessions.filter((x) => x.status === 'completed' || x.status === 'stopped') ?? [];
  const planned = finished.reduce((n, x) => n + x.planned_seconds, 0);
  const effective = finished.reduce((n, x) => n + x.effective_seconds, 0);
  const ratio = planned ? effective / planned : 0;
  const kpis: Array<[string, string, string]> = data ? [
    ['today', 'Hoje', duration(data.today_seconds)],
    ['week', 'Nesta semana', duration(data.week_seconds)],
    ['completed', 'Concluídas', String(data.completed)],
    ['average', 'Nota média', grade(data.average_score)],
    ['best', 'Melhor nota', grade(data.best_score)],
    ['streak', 'Sequência', `${data.streak} ${data.streak === 1 ? 'dia' : 'dias'}`],
  ] : [];

  return (
    <>
      <header className="head">
        <h1>Painel de Estudos</h1>
        <div className="seg" role="radiogroup" aria-label="Período">
          {PERIODS.map(([n, label]) => (
            <button key={n} role="radio" aria-checked={days === n} data-period={n} onClick={() => setDays(n)}>{label}</button>
          ))}
        </div>
      </header>
      <div className="screen study" data-screen="study">
        {(error ?? s.error) && <div className="msg error" role="alert">{error ?? s.error}</div>}
        <div className="st-grid">
          <Card icon="timer" title={s.active ? 'Sessão atual' : 'Nova sessão'} area="a-new">
            {s.active ? <ActiveSession api={s} /> : <NewSession api={s} />}
          </Card>
          <Card icon="ring" title="Tempo cumprido" area="a-ring">
            <Ring ratio={ratio} value={`${Math.round(ratio * 100)}%`} caption={planned ? `${duration(effective)} de ${duration(planned)}` : 'sem sessões'} />
            <div className="st-key"><span><i className="done" />Estudado</span><span><i />Restante</span></div>
          </Card>
          <Card icon="check" title="Resumo" area="a-kpis">
            <dl className="st-kpis">
              {kpis.map(([key, label, value]) => (
                <div key={key} data-kpi={key}><dt>{label}</dt><dd><b>{value}</b></dd></div>
              ))}
            </dl>
          </Card>
          <Card icon="bars" title="Horas por dia" area="a-hours">
            {data ? <HoursChart series={data.series} today={data.today} /> : <div className="loading">Carregando…</div>}
          </Card>
          <Card icon="wave" title="Notas por dia" area="a-grades">
            {data ? <GradesChart series={data.series} today={data.today} onOpen={onOpenSession} /> : <div className="loading">Carregando…</div>}
          </Card>
          <Card icon="list" title="Histórico de sessões" area="a-history"
            aside={data && data.stopped > 0 ? <span className="st-tag">{data.stopped} encerradas antes</span> : null}>
            {!data || data.sessions.length === 0 ? <p className="st-empty">Nenhuma sessão neste período.</p> : (
              <div className="st-scroll">
                <table className="st-history">
                  <thead><tr><th>Início</th><th>Planejado</th><th>Efetivo</th><th>Páginas</th><th>Exercícios</th><th>Nota</th><th>Status</th></tr></thead>
                  <tbody>
                    {data.sessions.map((x) => (
                      <tr key={x.id} data-session={x.id}>
                        <td><button className="st-link" onClick={() => onOpenSession(x.id)}>{dateTime(x.started_at)}</button></td>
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
              </div>
            )}
            <p className="st-note">A nota indica atividade registrada; não mede aprendizagem.</p>
          </Card>
        </div>
      </div>
    </>
  );
}
