/** Painel de Estudos: indicadores, nova sessão, gráficos e histórico. */
import { useEffect, useState, type FormEvent } from 'react';
import { workspace, type DocumentInfo } from '../api';
import { study, type Dashboard } from '../study/api';
import { GradesChart, HoursChart } from '../study/charts';
import { dateTime, grade, STATUS_LABEL } from '../study/SessionDetail';
import type { StudyApi } from '../study/useStudy';
import { clock, duration } from '../study/visibility';
import { GlassButton } from '../ui/GlassButton';
import { GlassPanel } from '../ui/GlassPanel';

const PERIODS: Array<[number, string]> = [[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [0, 'Tudo']];
const int = (v: string) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : null; };

function NewSession({ api: s }: { api: StudyApi }) {
  const [minutes, setMinutes] = useState('50');
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [docs, setDocs] = useState<DocumentInfo[]>([]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [reading, setReading] = useState(true);
  const [practice, setPractice] = useState(true);
  const [pageGoal, setPageGoal] = useState('');
  const [exGoal, setExGoal] = useState('');
  const [minPage, setMinPage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    workspace.get().then((w) => setDocs([w.slots.A, w.slots.B].filter((d): d is DocumentInfo => !!d))).catch(() => undefined);
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const m = Number(minutes.replace(',', '.'));
    if (!(m >= 1 && m <= 1440)) { setError('Informe a duração em minutos (1 a 1440).'); return; }
    setBusy(true);
    setError(null);
    try {
      await s.start({
        planned_minutes: m, name, subject, reading, practice,
        document_ids: docs.filter((d) => !off.has(d.id)).map((d) => d.id),
        page_goal: reading ? int(pageGoal) : null,
        exercise_goal: practice ? int(exGoal) : null,
      });
    } catch (err) {
      setError((err as Error).message);
      await s.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="st-form" onSubmit={submit} data-form="new-session">
      <label className="min">Minutos<input name="minutes" inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} /></label>
      <label>Objetivo (opcional)<input name="name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Matéria (opcional)<input name="subject" maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <fieldset>
        <label className="check"><input type="checkbox" name="reading" checked={reading} onChange={(e) => setReading(e.target.checked)} /> Leitura</label>
        <label className="check"><input type="checkbox" name="practice" checked={practice} onChange={(e) => setPractice(e.target.checked)} /> Prática</label>
        {docs.map((d) => (
          <label key={d.id} className="check" title={d.name}>
            <input type="checkbox" checked={!off.has(d.id)} onChange={(e) => setOff((cur) => { const n = new Set(cur); if (e.target.checked) n.delete(d.id); else n.add(d.id); return n; })} />
            <span>{d.name}</span>
          </label>
        ))}
      </fieldset>
      {reading && <label className="min">Meta de páginas<input name="pageGoal" inputMode="numeric" placeholder="estimar" value={pageGoal} onChange={(e) => setPageGoal(e.target.value)} /></label>}
      {practice && <label className="min">Meta de exercícios<input name="exGoal" inputMode="numeric" placeholder="estimar" value={exGoal} onChange={(e) => setExGoal(e.target.value)} /></label>}
      <label className="min" title="Tempo mínimo à vista para uma página contar como estudada (vale para as próximas sessões)">
        Mínimo por página (s)
        <input name="minPage" inputMode="numeric" value={minPage ?? String(s.minPageSeconds)} onChange={(e) => setMinPage(e.target.value)}
          onBlur={() => { const n = int(minPage ?? ''); setMinPage(null); if (n) void study.setMinPageSeconds(n).then(s.refresh).catch((e: Error) => setError(e.message)); }} />
      </label>
      <GlassButton className="btn" variant="primary" radius={21} bevel={18} type="submit" disabled={busy} data-action="start-session">Iniciar sessão</GlassButton>
      {error && <div className="msg error" role="alert">{error}</div>}
    </form>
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

  const a = s.active;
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
        <GlassPanel className="st-panel" radius={24} bevel={16}>
          {a ? (
            <div className="st-active" data-active={a.status}>
              <div>
                <b>{a.name || a.subject || 'Sessão de estudo'}</b>
                <span>{STATUS_LABEL[a.status]} · faltam {clock(s.remaining)} de {clock(a.planned_seconds)} · {a.pages_viewed} páginas · {a.exercises_done} exercícios</span>
                {a.pause_reason === 'recovery' && <span>O tempo em que o app ficou fechado ou sem resposta não foi contado.</span>}
              </div>
              <GlassButton className="btn" variant="primary" radius={21} bevel={18} data-action="toggle-session" onClick={() => void (a.status === 'paused' ? s.resume() : s.pause())}>
                {a.status === 'paused' ? 'Retomar' : 'Pausar'}
              </GlassButton>
              <GlassButton className="btn" variant="lens" radius={21} bevel={18} data-action="finish-session" onClick={() => void s.finish()}>Finalizar</GlassButton>
            </div>
          ) : (
            <NewSession api={s} />
          )}
        </GlassPanel>

        {(error ?? s.error) && <div className="msg error" role="alert">{error ?? s.error}</div>}
        {!data && !error && <div className="loading">Carregando o painel…</div>}

        {data && (
          <>
            <GlassPanel className="st-kpis" radius={24} bevel={16}>
              {kpis.map(([key, label, value]) => (
                <div key={key} data-kpi={key}><span>{label}</span><b>{value}</b></div>
              ))}
            </GlassPanel>
            <div className="st-charts">
              <GlassPanel className="st-panel" radius={24} bevel={16}><HoursChart series={data.series} today={data.today} /></GlassPanel>
              <GlassPanel className="st-panel" radius={24} bevel={16}><GradesChart series={data.series} today={data.today} onOpen={onOpenSession} /></GlassPanel>
            </div>
            <GlassPanel className="st-panel" radius={24} bevel={16}>
              <h2>Histórico de sessões{data.stopped > 0 && <small> · {data.stopped} encerradas antes do fim</small>}</h2>
              {data.sessions.length === 0 ? <p className="st-empty">Nenhuma sessão neste período.</p> : (
                <div className="st-scroll">
                  <table className="st-history">
                    <thead><tr><th>Início</th><th>Objetivo</th><th>Planejado</th><th>Efetivo</th><th>Páginas</th><th>Exercícios</th><th>Nota</th><th>Status</th></tr></thead>
                    <tbody>
                      {data.sessions.map((x) => (
                        <tr key={x.id} data-session={x.id}>
                          <td><button className="st-link" onClick={() => onOpenSession(x.id)}>{dateTime(x.started_at)}</button></td>
                          <td className="name" title={x.name}>{x.name || x.subject || '—'}</td>
                          <td>{duration(x.planned_seconds)}</td>
                          <td>{duration(x.effective_seconds)}</td>
                          <td>{x.pages_viewed}</td>
                          <td>{x.exercises_done}</td>
                          <td>{grade(x.score)}</td>
                          <td>{STATUS_LABEL[x.status]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="st-note">A nota indica produtividade e atividade registrada; não mede aprendizagem.</p>
            </GlassPanel>
          </>
        )}
      </div>
    </>
  );
}
