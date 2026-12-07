"""Painel de Estudos: motor de sessões (fonte única da verdade do cronômetro) e registro de atividades.

Tempo efetivo = soma dos trechos ativos (study_segment). Nada depende de contadores em memória.

Recuperação: a interface manda um sinal de vida a cada poucos segundos. Se o sinal sumir por mais de
GAP_LIMIT (app fechado, travado ou computador suspenso), o trecho é encerrado NO ÚLTIMO SINAL e a sessão fica
pausada. O mesmo acontece com qualquer sessão que estava rodando quando o backend inicia.
"""

import json
import threading
import time
import uuid
from collections.abc import Callable
from datetime import date, datetime, timedelta

from app.domain.models import ChatError
from app.infra.db import Database
from app.services.study_score import compute_score, estimate_exercise_goal, estimate_page_goal

# Chromium reduz temporizadores de janelas minimizadas para até 1 por minuto: o limite precisa ser maior que isso.
GAP_LIMIT = 150.0
ACTIVE = ("running", "paused")
DEFAULT_MIN_PAGE_SECONDS = 10
KEY_MIN_PAGE = "study.min_page_seconds"
MAX_MINUTES = 24 * 60
MAX_BATCH_SECONDS = 180.0
AUTO = 2  # modalidade não declarada: só entra na nota se fizer sentido (ver _end)


class StudyError(ChatError):
    pass


class StudyService:
    def __init__(self, db: Database, settings, clock: Callable[[], float] = time.time) -> None:
        self._db = db
        self._settings = settings
        self.clock = clock
        self._lock = threading.RLock()
        self._recover()

    # ------------------------------------------------------------------ configurações

    def min_page_seconds(self) -> int:
        return int(self._settings.get(KEY_MIN_PAGE) or DEFAULT_MIN_PAGE_SECONDS)

    def set_min_page_seconds(self, value: int) -> int:
        self._settings.set(KEY_MIN_PAGE, str(min(max(value, 1), 600)))
        return self.min_page_seconds()

    # ------------------------------------------------------------------ ciclo de vida

    def start(self, *, planned_minutes: float, name: str = "", subject: str = "", document_ids: list[str] | None = None,
              reading: bool | None = None, practice: bool | None = None, page_goal: int | None = None,
              exercise_goal: int | None = None) -> dict:
        if not 1 <= planned_minutes <= MAX_MINUTES:
            raise StudyError("bad_duration", f"A duração deve ficar entre 1 e {MAX_MINUTES} minutos.")
        planned = int(round(planned_minutes * 60))
        with self._lock:
            self._sync()
            if self._active_row() is not None:
                raise StudyError("already_active", "Já existe uma sessão ativa. Retome ou finalize antes de começar outra.")
            documents = self._documents(document_ids)
            auto_reading, auto_practice = reading is None, practice is None
            reading, practice = reading is not False, practice is not False
            basis = ex_basis = None
            if reading:
                if page_goal:
                    basis = "definida por você"
                else:
                    page_goal, basis = estimate_page_goal(
                        planned, practice, sum(d["pages"] for d in documents), self._avg_chars(documents))
            if practice:
                if exercise_goal:
                    ex_basis = "definida por você"
                else:
                    exercise_goal, ex_basis = estimate_exercise_goal(planned, reading)
            now = self.clock()
            sid = uuid.uuid4().hex
            with self._db.session() as conn:
                conn.execute(
                    "INSERT INTO study_session (id, name, subject, status, planned_seconds, created_at, last_seen_at,"
                    " plan_reading, plan_practice, page_goal, page_goal_basis, exercise_goal, exercise_goal_basis,"
                    " min_page_seconds, documents_json) VALUES (?,?,?,'running',?,?,?,?,?,?,?,?,?,?,?)",
                    (sid, name.strip(), subject.strip(), planned, now, now, AUTO if auto_reading else int(reading),
                     AUTO if auto_practice else int(practice),
                     page_goal if reading else None, basis, exercise_goal if practice else None, ex_basis,
                     self.min_page_seconds(), json.dumps(documents)))
                conn.execute("INSERT INTO study_segment (session_id, started_at) VALUES (?, ?)", (sid, now))
            return self._summary(self._row(sid))

    def pause(self, session_id: str) -> dict:
        with self._lock:
            self._sync()
            row = self._row(session_id)
            if row["status"] == "running":
                now = self.clock()
                with self._db.session() as conn:
                    self._close_segment(conn, session_id, now)
                    conn.execute("UPDATE study_session SET status='paused', pause_reason='user', last_seen_at=? WHERE id=?",
                                 (now, session_id))
            return self._summary(self._row(session_id))

    def resume(self, session_id: str) -> dict:
        with self._lock:
            self._sync()
            row = self._row(session_id)
            if row["status"] == "paused":
                now = self.clock()
                with self._db.session() as conn:
                    conn.execute("INSERT INTO study_segment (session_id, started_at) VALUES (?, ?)", (session_id, now))
                    conn.execute("UPDATE study_session SET status='running', pause_reason=NULL, last_seen_at=? WHERE id=?",
                                 (now, session_id))
            elif row["status"] not in ACTIVE:
                raise StudyError("finished", "Esta sessão já foi encerrada.")
            return self._summary(self._row(session_id))

    def finish(self, session_id: str) -> dict:
        """Encerramento pedido pelo usuário (idempotente)."""
        with self._lock:
            self._sync()
            row = self._row(session_id)
            if row["status"] in ACTIVE:
                self._end(session_id, "stopped", self.clock())
            return self._summary(self._row(session_id))

    def heartbeat(self, batch_id: str | None = None, pages: list[dict] | None = None) -> dict:
        with self._lock:
            row = self._active_row()
            # só com sinal recente: depois de um sumiço o lote não vale (a sessão será pausada no último sinal)
            if (row is not None and row["status"] == "running" and pages and batch_id
                    and self.clock() - row["last_seen_at"] <= GAP_LIMIT):
                self._add_pages(row, batch_id, pages)
            self._sync()
            row = self._active_row()
            if row is not None:
                with self._db.session() as conn:
                    conn.execute("UPDATE study_session SET last_seen_at=? WHERE id=?", (self.clock(), row["id"]))
            return self.state()

    def state(self) -> dict:
        """Sessão ativa (se houver) e o resultado ainda não visto (ex.: terminou sozinha)."""
        with self._lock:
            self._sync()
            row = self._active_row()
            with self._db.session() as conn:
                unseen = conn.execute(
                    "SELECT * FROM study_session WHERE status IN ('completed','stopped') AND result_seen=0 "
                    "ORDER BY ended_at DESC LIMIT 1").fetchone()
            return {"active": self._summary(row) if row else None,
                    "finished": self._summary(unseen) if unseen else None,
                    "min_page_seconds": self.min_page_seconds()}

    def acknowledge(self, session_id: str) -> None:
        with self._db.session() as conn:
            conn.execute("UPDATE study_session SET result_seen=1 WHERE id=?", (session_id,))

    # ------------------------------------------------------------------ atividades

    def running_session_id(self) -> str | None:
        with self._lock:
            self._sync()
            row = self._active_row()
            return row["id"] if row and row["status"] == "running" else None

    def record(self, session_id: str | None, kind: str, ref: str, title: str = "", score: float | None = None,
               detail: dict | None = None) -> None:
        """Registra uma atividade. `session_id` é a sessão que estava rodando quando a ação começou.

        Idempotente por (sessão, tipo, referência); um reenvio avaliado guarda a MELHOR nota.
        """
        if session_id is None:
            return
        with self._lock, self._db.session() as conn:
            row = conn.execute("SELECT status FROM study_session WHERE id=?", (session_id,)).fetchone()
            if row is None or row["status"] not in ACTIVE:
                return  # encerrada: a nota já foi calculada
            conn.execute(
                "INSERT INTO study_activity (session_id, kind, ref, at, title, score, detail_json) VALUES (?,?,?,?,?,?,?) "
                "ON CONFLICT (session_id, kind, ref) DO UPDATE SET "
                "score = CASE WHEN excluded.score IS NULL THEN score WHEN score IS NULL OR excluded.score > score "
                "THEN excluded.score ELSE score END",
                (session_id, kind, ref, self.clock(), title[:200], score, json.dumps(detail or {})))

    def _add_pages(self, row, batch_id: str, pages: list[dict]) -> None:
        now = self.clock()
        # não aceita mais tempo de visualização do que o tempo que passou desde o último sinal (com folga)
        limit = min(max(now - row["last_seen_at"], 0) + 2, MAX_BATCH_SECONDS)
        with self._db.session() as conn:
            deadline = self._deadline(conn, row)
            if deadline is not None and deadline < now:
                limit = min(limit, max(deadline - row["last_seen_at"], 0) + 2)
                now = deadline  # nada fica registrado depois do fim da sessão
            done = conn.execute("INSERT OR IGNORE INTO study_batch (session_id, batch_id) VALUES (?,?)",
                                (row["id"], batch_id)).rowcount
            if not done:
                return
            for item in pages:
                doc = conn.execute("SELECT name, sha256, pages FROM document WHERE id=?", (item["document_id"],)).fetchone()
                page, seconds = int(item["page"]), min(float(item["seconds"]), limit)
                if doc is None or not 1 <= page <= doc["pages"] or seconds <= 0:
                    continue
                conn.execute(
                    "INSERT INTO study_page (session_id, doc_key, page, document_id, document_name, seconds, first_seen_at)"
                    " VALUES (?,?,?,?,?,?,?) ON CONFLICT (session_id, doc_key, page) DO UPDATE SET "
                    "seconds = seconds + excluded.seconds, document_id = excluded.document_id",
                    (row["id"], doc["sha256"], page, item["document_id"], doc["name"], seconds, now))
                conn.execute(
                    "UPDATE study_page SET counted_at=? WHERE session_id=? AND doc_key=? AND page=? "
                    "AND counted_at IS NULL AND seconds >= ?",
                    (now, row["id"], doc["sha256"], page, row["min_page_seconds"]))

    # ------------------------------------------------------------------ consultas

    def dashboard(self, days: int) -> dict:
        """days = 7, 30, 90 ou 0 (todo o período). Datas no fuso local do computador."""
        with self._lock:
            self._sync()
            today = date.fromtimestamp(self.clock())
            with self._db.session() as conn:
                rows = conn.execute("SELECT * FROM study_session ORDER BY created_at DESC").fetchall()
                segments = conn.execute("SELECT * FROM study_segment").fetchall()
            per_day: dict[date, float] = {}
            for seg in segments:
                for day, seconds in _split_by_day(seg["started_at"], seg["ended_at"] or self.clock()):
                    per_day[day] = per_day.get(day, 0) + seconds
            if days > 0:
                first = today - timedelta(days=days - 1)
            else:
                first = min([*per_day, *(date.fromtimestamp(r["created_at"]) for r in rows)], default=today)
            # entra no período quem foi criada nele ou teve tempo ativo nele (ex.: cruzou a meia-noite)
            active_in = {seg["session_id"] for seg in segments
                         if date.fromtimestamp(seg["ended_at"] or self.clock()) >= first
                         and (seg["ended_at"] or self.clock()) > seg["started_at"]}
            in_range = [r for r in rows if date.fromtimestamp(r["created_at"]) >= first or r["id"] in active_in]
            finished = [r for r in in_range if r["status"] not in ACTIVE]
            scores = [r["score"] for r in finished if r["score"] is not None]

            series = []
            for offset in range((today - first).days + 1):
                day = first + timedelta(days=offset)
                grades = [{"session_id": r["id"], "name": r["name"], "score": r["score"], "at": r["created_at"]}
                          for r in reversed(finished)
                          if r["score"] is not None and max(date.fromtimestamp(r["created_at"]), first) == day]
                series.append({"date": day.isoformat(), "seconds": round(per_day.get(day, 0)), "grades": grades,
                               "average": round(sum(g["score"] for g in grades) / len(grades), 1) if grades else None})

            week_start = today - timedelta(days=today.weekday())
            studied = {d for d, s in per_day.items() if s >= 60}
            cursor = today if today in studied else today - timedelta(days=1)
            streak = 0
            while cursor in studied:
                streak, cursor = streak + 1, cursor - timedelta(days=1)

            return {
                "days": days, "today": today.isoformat(),
                "today_seconds": round(per_day.get(today, 0)),
                "week_seconds": round(sum(s for d, s in per_day.items() if d >= week_start)),
                "completed": sum(r["status"] == "completed" for r in in_range),
                "stopped": sum(r["status"] == "stopped" for r in in_range),
                "average_score": round(sum(scores) / len(scores), 1) if scores else None,
                "best_score": max(scores, default=None),
                "streak": streak,
                "series": series,
                "sessions": [self._summary(r) for r in in_range],
                "min_page_seconds": self.min_page_seconds(),
            }

    def detail(self, session_id: str) -> dict:
        with self._lock:
            self._sync()
            row = self._row(session_id)
            summary = self._summary(row)
            with self._db.session() as conn:
                segments = conn.execute("SELECT * FROM study_segment WHERE session_id=? ORDER BY started_at, id",
                                        (session_id,)).fetchall()
                pages = conn.execute("SELECT * FROM study_page WHERE session_id=? ORDER BY first_seen_at, page",
                                     (session_id,)).fetchall()
                activities = conn.execute("SELECT * FROM study_activity WHERE session_id=? ORDER BY at, id",
                                          (session_id,)).fetchall()
                loaded = conn.execute("SELECT id, slot, sha256 FROM document").fetchall()
                available = {r["id"]: r["slot"] for r in loaded}
                labs = {r["id"] for r in conn.execute("SELECT id FROM lab_exercise")}
            current_id = {r["sha256"]: r["id"] for r in loaded}
            last_id = {p["doc_key"]: p["document_id"] for p in pages}
            doc_id = {key: current_id.get(key, value) for key, value in last_id.items()}
            pauses = [{"from": a["ended_at"], "to": b["started_at"]} for a, b in zip(segments, segments[1:])]
            last_end = segments[-1]["ended_at"] if segments else None
            if last_end and row["status"] == "paused":
                pauses.append({"from": last_end, "to": None})
            elif last_end and row["ended_at"] and row["ended_at"] - last_end >= 1:
                pauses.append({"from": last_end, "to": row["ended_at"], "ended": True})  # encerrada sem retomar

            timeline = [{"at": row["created_at"], "kind": "session_started", "text": "Sessão iniciada", "score": None}]
            for p in pauses:
                timeline.append({"at": p["from"], "kind": "paused", "text": "Pausa", "score": None})
                if p["to"] and not p.get("ended"):
                    timeline.append({"at": p["to"], "kind": "resumed", "text": "Retomada", "score": None})
            timeline += [{"at": p["counted_at"], "kind": "page", "score": None,
                          "text": f"Página {p['page']} de {p['document_name']}"} for p in pages if p["counted_at"]]
            timeline += [{"at": a["at"], "kind": a["kind"], "text": a["title"], "score": a["score"]} for a in activities]
            if row["ended_at"]:
                timeline.append({"at": row["ended_at"], "kind": "session_ended", "text": "Sessão encerrada", "score": None})
            timeline.sort(key=lambda e: e["at"])

            return {
                **summary,
                "pauses": [{"from": p["from"], "to": p["to"]} for p in pauses],
                "timeline": timeline,
                "pages": [{"document_id": doc_id[p["doc_key"]], "document_name": p["document_name"], "page": p["page"],
                           "seconds": round(p["seconds"]), "counted": p["counted_at"] is not None,
                           "slot": available.get(doc_id[p["doc_key"]])} for p in pages],
                "activities": [{"kind": a["kind"], "ref": a["ref"], "at": a["at"], "title": a["title"],
                                "score": a["score"], "detail": json.loads(a["detail_json"]),
                                "available": a["kind"].startswith("lab_") and
                                json.loads(a["detail_json"]).get("exercise_id") in labs} for a in activities],
            }

    # ------------------------------------------------------------------ internos

    def _recover(self) -> None:
        with self._db.session() as conn:
            for row in conn.execute("SELECT * FROM study_session WHERE status='running'").fetchall():
                self._interrupt(conn, row)
        self._sync()

    def _interrupt(self, conn, row) -> None:
        """A interface sumiu: o trecho vale só até o último sinal (limitado ao tempo planejado)."""
        end = row["last_seen_at"]
        deadline = self._deadline(conn, row)
        if deadline is not None and deadline <= end:
            self._end(row["id"], "completed", deadline, conn)
            return
        self._close_segment(conn, row["id"], end)
        conn.execute("UPDATE study_session SET status='paused', pause_reason='recovery' WHERE id=?", (row["id"],))

    def _sync(self) -> None:
        """Aplica o que o relógio já determinou: interrupção por falta de sinal e fim do tempo planejado."""
        with self._db.session() as conn:
            row = conn.execute("SELECT * FROM study_session WHERE status='running'").fetchone()
            if row is None:
                return
            now = self.clock()
            if now - row["last_seen_at"] > GAP_LIMIT:
                self._interrupt(conn, row)
                return
            deadline = self._deadline(conn, row)
            if deadline is not None and deadline <= now:
                self._end(row["id"], "completed", deadline, conn)

    def _deadline(self, conn, row) -> float | None:
        """Instante em que o trecho aberto completa o tempo planejado."""
        closed, open_start = 0.0, None
        for seg in conn.execute("SELECT * FROM study_segment WHERE session_id=?", (row["id"],)):
            if seg["ended_at"] is None:
                open_start = seg["started_at"]
            else:
                closed += seg["ended_at"] - seg["started_at"]
        return None if open_start is None else open_start + max(row["planned_seconds"] - closed, 0)

    @staticmethod
    def _close_segment(conn, session_id: str, at: float) -> None:
        conn.execute("UPDATE study_segment SET ended_at=MAX(started_at, ?) WHERE session_id=? AND ended_at IS NULL",
                     (at, session_id))

    def _end(self, session_id: str, status: str, at: float, conn=None) -> None:
        if conn is None:
            with self._db.session() as own:
                self._end(session_id, status, at, own)
            return
        self._close_segment(conn, session_id, at)
        row = conn.execute("SELECT * FROM study_session WHERE id=?", (session_id,)).fetchone()
        effective = self._effective(conn, session_id)
        pages = self._page_count(conn, session_id)
        # sem declaração: leitura vale se havia PDF ou página vista; prática, se algum exercício foi aberto
        reading, practice = bool(row["plan_reading"]), bool(row["plan_practice"])
        if row["plan_reading"] == AUTO:
            reading = pages > 0 or bool(json.loads(row["documents_json"]))
        if row["plan_practice"] == AUTO:
            practice = conn.execute("SELECT 1 FROM study_activity WHERE session_id=? LIMIT 1",
                                    (session_id,)).fetchone() is not None
        score = compute_score(
            planned_seconds=row["planned_seconds"], effective_seconds=effective,
            plan_reading=reading, plan_practice=practice, pages=pages,
            page_goal=row["page_goal"], exercise_scores=self._done_scores(conn, session_id),
            exercise_goal=row["exercise_goal"])
        conn.execute("UPDATE study_session SET status=?, ended_at=?, pause_reason=NULL, score=?, score_json=? WHERE id=?",
                     (status, at, score["final"], json.dumps(score), session_id))

    def _effective(self, conn, session_id: str) -> float:
        return conn.execute("SELECT COALESCE(SUM(COALESCE(ended_at, ?) - started_at), 0) FROM study_segment "
                            "WHERE session_id=?", (self.clock(), session_id)).fetchone()[0]

    @staticmethod
    def _page_count(conn, session_id: str) -> int:
        return conn.execute("SELECT COUNT(*) FROM study_page WHERE session_id=? AND counted_at IS NOT NULL",
                            (session_id,)).fetchone()[0]

    @staticmethod
    def _done_scores(conn, session_id: str) -> list[float | None]:
        return [r["score"] for r in conn.execute(
            "SELECT score FROM study_activity WHERE session_id=? AND kind IN ('exercise_done','lab_graded')", (session_id,))]

    def _active_row(self):
        with self._db.session() as conn:
            return conn.execute("SELECT * FROM study_session WHERE status IN ('running','paused')").fetchone()

    def _row(self, session_id: str):
        with self._db.session() as conn:
            row = conn.execute("SELECT * FROM study_session WHERE id=?", (session_id,)).fetchone()
        if row is None:
            raise StudyError("not_found", "Sessão não encontrada.")
        return row

    def _summary(self, row) -> dict:
        with self._db.session() as conn:
            effective = self._effective(conn, row["id"])
            pages = self._page_count(conn, row["id"])
            scores = self._done_scores(conn, row["id"])
            started = conn.execute("SELECT COUNT(DISTINCT ref) FROM study_activity WHERE session_id=? "
                                   "AND kind IN ('exercise_started','lab_started')", (row["id"],)).fetchone()[0]
        graded = [s for s in scores if s is not None]
        return {
            "id": row["id"], "name": row["name"], "subject": row["subject"], "status": row["status"],
            "pause_reason": row["pause_reason"], "planned_seconds": row["planned_seconds"],
            "effective_seconds": min(effective, row["planned_seconds"]),
            "started_at": row["created_at"], "ended_at": row["ended_at"],
            "plan_reading": bool(row["plan_reading"]), "plan_practice": bool(row["plan_practice"]),
            "page_goal": row["page_goal"], "page_goal_basis": row["page_goal_basis"],
            "exercise_goal": row["exercise_goal"], "exercise_goal_basis": row["exercise_goal_basis"],
            "min_page_seconds": row["min_page_seconds"], "documents": json.loads(row["documents_json"]),
            "pages_viewed": pages, "exercises_started": started, "exercises_done": len(scores),
            "performance": round(sum(graded) / len(graded), 1) if graded else None,
            "score": row["score"], "score_detail": json.loads(row["score_json"]) if row["score_json"] else None,
        }

    def _documents(self, document_ids: list[str] | None) -> list[dict]:
        with self._db.session() as conn:
            rows = conn.execute("SELECT id, name, pages FROM document ORDER BY slot").fetchall()
        return [dict(r) for r in rows if document_ids is None or r["id"] in document_ids]

    def _avg_chars(self, documents: list[dict]) -> float:
        total = pages = 0
        with self._db.session() as conn:
            for doc in documents:
                total += conn.execute("SELECT COALESCE(SUM(LENGTH(text)), 0) FROM chunk WHERE document_id=?",
                                      (doc["id"],)).fetchone()[0]
                pages += doc["pages"]
        # os trechos se sobrepõem em ~20%
        return total * 0.8 / pages if pages else 0.0


def _split_by_day(start: float, end: float):
    """Divide um intervalo pelos dias locais (um estudo que passa da meia-noite conta nos dois)."""
    while start < end:
        day = date.fromtimestamp(start)
        midnight = datetime.combine(day + timedelta(days=1), datetime.min.time()).timestamp()
        stop = min(end, midnight)
        yield day, stop - start
        start = stop
