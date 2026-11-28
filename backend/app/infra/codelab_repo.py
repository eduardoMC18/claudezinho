"""Persistência do Laboratório de Código (SQLite)."""

import json
from dataclasses import dataclass
from typing import Any

from app.infra.conversations_repo import now_iso
from app.infra.db import Database


@dataclass
class LabRow:
    id: str
    created_at: str
    updated_at: str
    title: str
    language: str
    difficulty: str
    kind: str
    subject: str
    exercise: dict
    hints: list[str]
    hints_revealed: int
    references: list[dict]
    context: list[dict]
    code: str
    solution: dict | None
    best_score: float | None
    model: str | None
    usage: dict | None


def _row(r) -> LabRow:
    return LabRow(
        id=r["id"], created_at=r["created_at"], updated_at=r["updated_at"], title=r["title"], language=r["language"],
        difficulty=r["difficulty"], kind=r["kind"], subject=r["subject"], exercise=json.loads(r["exercise_json"]),
        hints=json.loads(r["hints_json"]), hints_revealed=r["hints_revealed"],
        references=json.loads(r["references_json"]), context=json.loads(r["context_json"]), code=r["code"],
        solution=json.loads(r["solution_json"]) if r["solution_json"] else None, best_score=r["best_score"],
        model=r["model"], usage=json.loads(r["usage_json"]) if r["usage_json"] else None,
    )


def _j(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


class CodeLabRepository:
    def __init__(self, db: Database) -> None:
        self._db = db

    def add(self, row: LabRow) -> None:
        with self._db.session() as conn:
            conn.execute(
                "INSERT INTO lab_exercise (id, created_at, updated_at, title, language, difficulty, kind, subject, "
                "exercise_json, hints_json, hints_revealed, references_json, context_json, code, solution_json, "
                "best_score, model, usage_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (row.id, row.created_at, row.updated_at, row.title, row.language, row.difficulty, row.kind,
                 row.subject, _j(row.exercise), _j(row.hints), row.hints_revealed, _j(row.references),
                 _j(row.context), row.code, _j(row.solution) if row.solution else None, row.best_score, row.model,
                 _j(row.usage) if row.usage else None),
            )

    def get(self, exercise_id: str) -> LabRow | None:
        with self._db.session() as conn:
            r = conn.execute("SELECT * FROM lab_exercise WHERE id = ?", (exercise_id,)).fetchone()
        return _row(r) if r else None

    def all(self, limit: int = 100) -> list[dict]:
        with self._db.session() as conn:
            rows = conn.execute(
                "SELECT e.id, e.created_at, e.updated_at, e.title, e.language, e.difficulty, e.kind, e.subject, "
                "e.best_score, e.solution_json IS NOT NULL AS solution_shown, "
                "(SELECT COUNT(*) FROM lab_submission s WHERE s.exercise_id = e.id) AS submissions, "
                "(SELECT score FROM lab_submission s WHERE s.exercise_id = e.id ORDER BY created_at DESC LIMIT 1) "
                "AS last_score FROM lab_exercise e ORDER BY e.updated_at DESC LIMIT ?", (limit,),
            ).fetchall()
        return [dict(r) | {"solution_shown": bool(r["solution_shown"])} for r in rows]

    def recent_titles(self, limit: int = 8) -> list[tuple[str, str]]:
        with self._db.session() as conn:
            rows = conn.execute("SELECT title, kind FROM lab_exercise ORDER BY created_at DESC LIMIT ?",
                                (limit,)).fetchall()
        return [(r["title"], r["kind"]) for r in rows]

    def save_code(self, exercise_id: str, code: str) -> None:
        with self._db.session() as conn:
            conn.execute("UPDATE lab_exercise SET code = ?, updated_at = ? WHERE id = ?", (code, now_iso(), exercise_id))

    def reveal_hint(self, exercise_id: str, count: int) -> None:
        with self._db.session() as conn:
            conn.execute("UPDATE lab_exercise SET hints_revealed = ?, updated_at = ? WHERE id = ?",
                         (count, now_iso(), exercise_id))

    def save_solution(self, exercise_id: str, solution: dict) -> None:
        with self._db.session() as conn:
            conn.execute("UPDATE lab_exercise SET solution_json = ?, updated_at = ? WHERE id = ?",
                         (_j(solution), now_iso(), exercise_id))

    def add_submission(self, submission_id: str, exercise_id: str, code: str, grade: dict, score: float) -> None:
        now = now_iso()
        with self._db.session() as conn:
            conn.execute("INSERT INTO lab_submission (id, exercise_id, created_at, code, grade_json, score) "
                         "VALUES (?,?,?,?,?,?)", (submission_id, exercise_id, now, code, _j(grade), score))
            conn.execute("UPDATE lab_exercise SET code = ?, updated_at = ?, "
                         "best_score = MAX(COALESCE(best_score, 0), ?) WHERE id = ?", (code, now, score, exercise_id))

    def submissions(self, exercise_id: str) -> list[dict]:
        with self._db.session() as conn:
            rows = conn.execute("SELECT id, created_at, code, grade_json, score FROM lab_submission "
                                "WHERE exercise_id = ? ORDER BY created_at", (exercise_id,)).fetchall()
        return [{"id": r["id"], "created_at": r["created_at"], "code": r["code"], "score": r["score"],
                 "grade": json.loads(r["grade_json"])} for r in rows]

    def delete(self, exercise_id: str) -> bool:
        with self._db.session() as conn:
            return conn.execute("DELETE FROM lab_exercise WHERE id = ?", (exercise_id,)).rowcount > 0
