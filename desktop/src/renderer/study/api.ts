/** Cliente e tipos do Painel de Estudos. */
import { api } from '../api';

export type StudyStatus = 'running' | 'paused' | 'completed' | 'stopped';

export interface ScoreDim { label: string; applicable: boolean; score: number | null; weight: number; base_weight: number; explanation: string }
export interface ScoreDetail { final: number; comment: string; dimensions: Record<'time' | 'pages' | 'exercises', ScoreDim> }

export interface StudySession {
  id: string;
  name: string;
  subject: string;
  status: StudyStatus;
  pause_reason: 'user' | 'recovery' | null;
  planned_seconds: number;
  effective_seconds: number;
  started_at: number;
  ended_at: number | null;
  plan_reading: boolean;
  plan_practice: boolean;
  page_goal: number | null;
  page_goal_basis: string | null;
  exercise_goal: number | null;
  exercise_goal_basis: string | null;
  min_page_seconds: number;
  documents: Array<{ id: string; name: string; pages: number }>;
  pages_viewed: number;
  exercises_started: number;
  exercises_done: number;
  performance: number | null;
  score: number | null;
  score_detail: ScoreDetail | null;
}

export interface StudyState { active: StudySession | null; finished: StudySession | null; min_page_seconds: number }
export interface DayPoint { date: string; seconds: number; average: number | null; grades: Array<{ session_id: string; name: string; score: number; at: number }> }
export interface Dashboard {
  days: number;
  today: string;
  today_seconds: number;
  week_seconds: number;
  completed: number;
  stopped: number;
  average_score: number | null;
  best_score: number | null;
  streak: number;
  series: DayPoint[];
  sessions: StudySession[];
  min_page_seconds: number;
}
export interface SessionDetailData extends StudySession {
  pauses: Array<{ from: number; to: number | null }>;
  timeline: Array<{ at: number; kind: string; text: string; score: number | null }>;
  pages: Array<{ document_id: string; document_name: string; page: number; seconds: number; counted: boolean; slot: 'A' | 'B' | null }>;
  activities: Array<{ kind: string; ref: string; at: number; title: string; score: number | null; available: boolean; detail: { exercise_id?: string; type?: string; outcome?: string } }>;
}
export interface PageView { document_id: string; page: number; seconds: number }
export interface StartBody {
  planned_minutes: number;
  name: string;
  subject: string;
  document_ids: string[] | null;
  reading: boolean;
  practice: boolean;
  page_goal: number | null;
  exercise_goal: number | null;
}

const base = (id: string) => `/study/sessions/${encodeURIComponent(id)}`;
export const study = {
  state: () => api<StudyState>('/study/state'),
  heartbeat: (batch_id: string | null, pages: PageView[]) => api<StudyState>('/study/heartbeat', { method: 'POST', json: { batch_id, pages } }),
  start: (body: StartBody) => api<StudySession>('/study/sessions', { method: 'POST', json: body }),
  pause: (id: string) => api<StudySession>(base(id) + '/pause', { method: 'POST' }),
  resume: (id: string) => api<StudySession>(base(id) + '/resume', { method: 'POST' }),
  finish: (id: string) => api<StudySession>(base(id) + '/finish', { method: 'POST' }),
  seen: (id: string) => api<void>(base(id) + '/seen', { method: 'POST' }),
  detail: (id: string) => api<SessionDetailData>(base(id)),
  dashboard: (days: number) => api<Dashboard>(`/study/dashboard?days=${days}`),
  setMinPageSeconds: (min_page_seconds: number) => api<{ min_page_seconds: number }>('/study/preferences', { method: 'PUT', json: { min_page_seconds } }),
};
