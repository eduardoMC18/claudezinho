"""Painel de Estudos: cronômetro, recuperação, páginas, integrações e nota (relógio falso, IA falsa)."""

from datetime import datetime

import pytest

from app.services.study_score import compute_score, estimate_page_goal
from tests.conftest import HEADERS, build_app
from fastapi.testclient import TestClient


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 3, 10, 0, 0).timestamp()

    def __call__(self) -> float:
        return self.now


@pytest.fixture()
def clock():
    return Clock()


@pytest.fixture()
def study(client, clock):
    service = client.app.state.study
    service.clock = clock
    return service


def advance(study, clock, seconds, pages=None, batch=None):
    """Passa o tempo mandando o sinal de vida, como a interface faz."""
    left = seconds
    while left > 0:
        step = min(5, left)
        clock.now += step
        views = [{"document_id": d, "page": p, "seconds": step} for d, p in (pages or [])]
        study.heartbeat(f"{batch or 'b'}-{clock.now}", views)
        left -= step


def current(study):
    return study.state()["active"]


def load(client, make_pdf, slot, name, pages=5):
    r = client.put(f"/workspace/slots/{slot}", json={"path": str(make_pdf(name, pages))}, headers=HEADERS)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def start(client, **body):
    r = client.post("/study/sessions", json={"planned_minutes": 50, **body}, headers=HEADERS)
    assert r.status_code == 200, r.text
    return r.json()


def test_start_and_single_active_session(client, study):
    s = start(client, name="Redes")
    assert s["status"] == "running" and s["planned_seconds"] == 3000
    r = client.post("/study/sessions", json={"planned_minutes": 10}, headers=HEADERS)
    assert r.status_code == 409 and r.json()["detail"]["kind"] == "already_active"
    assert client.get("/study/state", headers=HEADERS).json()["active"]["id"] == s["id"]


def test_pause_resume_excludes_paused_time(client, study, clock):
    s = start(client)
    advance(study, clock, 120)
    study.pause(s["id"])
    clock.now += 3600
    assert current(study)["effective_seconds"] == pytest.approx(120)
    study.resume(s["id"])
    advance(study, clock, 60)
    assert current(study)["effective_seconds"] == pytest.approx(180)
    detail = study.detail(s["id"])
    assert len(detail["pauses"]) == 1 and detail["pauses"][0]["to"] - detail["pauses"][0]["from"] == pytest.approx(3600)


def test_early_finish_is_idempotent(client, study, clock):
    s = start(client)
    advance(study, clock, 600)
    done = study.finish(s["id"])
    clock.now += 100
    again = study.finish(s["id"])
    assert done["status"] == "stopped" and done["effective_seconds"] == pytest.approx(600)
    assert again["ended_at"] == done["ended_at"] and again["score"] == done["score"]
    assert study.state()["finished"]["id"] == s["id"]
    study.acknowledge(s["id"])
    assert study.state() == {"active": None, "finished": None, "min_page_seconds": 10}


def test_automatic_finish_at_planned_time(client, study, clock):
    s = start(client, planned_minutes=2)
    started = clock.now
    advance(study, clock, 300)
    assert current(study) is None
    done = study.detail(s["id"])
    assert done["status"] == "completed" and done["effective_seconds"] == pytest.approx(120)
    assert done["ended_at"] == pytest.approx(started + 120)


def test_recovery_after_restart_ignores_closed_time(client, study, clock, db_path, secrets, fake_anthropic):
    s = start(client)
    advance(study, clock, 90)
    clock.now += 4000  # app fechado
    reopened = TestClient(build_app(db_path, secrets, fake_anthropic)).app.state.study
    reopened.clock = clock
    state = reopened.state()["active"]
    assert state["id"] == s["id"] and state["status"] == "paused" and state["pause_reason"] == "recovery"
    assert state["effective_seconds"] == pytest.approx(90)


def test_missing_heartbeat_pauses_at_last_signal(client, study, clock):
    start(client)
    advance(study, clock, 30)
    clock.now += 1000  # computador suspenso
    state = current(study)
    assert state["status"] == "paused" and state["effective_seconds"] == pytest.approx(30)


def test_unique_pages_minimum_time_and_two_pdfs(client, study, clock, make_pdf):
    a, b = load(client, make_pdf, "A", "a.pdf"), load(client, make_pdf, "B", "b.pdf", 4)
    s = start(client)
    advance(study, clock, 5, [(a, 1)])
    assert current(study)["pages_viewed"] == 0  # abaixo do mínimo
    advance(study, clock, 10, [(a, 1), (b, 1)])
    assert current(study)["pages_viewed"] == 2
    advance(study, clock, 20, [(a, 1)])  # voltar à mesma página não soma
    assert current(study)["pages_viewed"] == 2
    advance(study, clock, 15, [(a, 99), ("inexistente", 1)])
    assert current(study)["pages_viewed"] == 2
    assert {p["document_name"] for p in study.detail(s["id"])["pages"]} == {"a.pdf", "b.pdf"}


def test_same_file_in_both_panels_counts_once(client, study, clock, make_pdf):
    path = str(make_pdf("igual.pdf", 3))
    ids = [client.put(f"/workspace/slots/{s}", json={"path": path}, headers=HEADERS).json()["id"] for s in "AB"]
    start(client)
    advance(study, clock, 30, [(ids[0], 2), (ids[1], 2)])
    assert current(study)["pages_viewed"] == 1


def test_duplicate_batches_and_inflated_time_are_ignored(client, study, clock, make_pdf):
    a = load(client, make_pdf, "A", "a.pdf")
    s = start(client)
    clock.now += 5
    view = [{"document_id": a, "page": 1, "seconds": 6}]
    study.heartbeat("lote-1", view)
    study.heartbeat("lote-1", view)
    assert study.detail(s["id"])["pages"][0]["seconds"] == 6
    clock.now += 1
    study.heartbeat("lote-2", [{"document_id": a, "page": 2, "seconds": 9999}])
    assert study.detail(s["id"])["pages"][1]["seconds"] <= 3


def test_nothing_is_tracked_while_paused(client, study, clock, make_pdf):
    a = load(client, make_pdf, "A", "a.pdf")
    s = start(client)
    study.pause(s["id"])
    advance(study, clock, 60, [(a, 1)])
    study.record(study.running_session_id(), "exercise_done", "x", score=10)
    state = current(study)
    assert (state["pages_viewed"], state["exercises_done"], state["effective_seconds"]) == (0, 0, 0)


def _with_gemini_key(client):
    r = client.put("/settings/ai/providers/gemini/key", json={"api_key": "CHAVE-FALSA-123456"}, headers=HEADERS)
    assert r.status_code == 204


def test_traditional_exercises_are_tracked(client, study, clock, make_pdf):
    load(client, make_pdf, "A", "a.pdf")
    _with_gemini_key(client)
    s = start(client)
    exercise = client.post("/exercises/generate", json={"kind": "objective"}, headers=HEADERS).json()
    assert current(study)["exercises_started"] == 1 and current(study)["exercises_done"] == 0  # só abrir não conclui
    r = client.post(f"/exercises/{exercise['id']}/answer", json={"option": "a"}, headers=HEADERS)
    assert r.status_code == 200, r.text
    client.post(f"/exercises/{exercise['id']}/answer", json={"option": "a"}, headers=HEADERS)  # 409, não duplica
    state = current(study)
    assert state["exercises_done"] == 1 and state["performance"] == (10 if r.json()["correct"] else 0)
    assert study.finish(s["id"])["exercises_done"] == 1


def test_code_lab_is_tracked(client, study, clock, make_topic_pdf):
    path = make_topic_pdf("python.pdf", [
        "Programação em Python: funções, listas e laços.\ndef soma(lista):\n    total = 0\n    for x in lista:\n"
        "        total += x\n    return total\nExercício: implemente uma função.",
        "class Pilha:\n    def __init__(self):\n        self.itens = []\n    def push(self, x):\n"
        "        self.itens.append(x)\n\nimport sys\nprint(soma([1, 2, 3]))\nAlgoritmo, variável, retorno.",
    ])
    client.put("/workspace/slots/A", json={"path": str(path)}, headers=HEADERS)
    _with_gemini_key(client)
    s = start(client)
    r = client.post("/codelab/exercises", json={}, headers=HEADERS)
    assert r.status_code == 200, r.text
    ex = r.json()
    client.get(f"/codelab/exercises/{ex['id']}", headers=HEADERS)
    assert current(study)["exercises_done"] == 0  # abrir o editor não conclui
    for _ in range(2):
        g = client.post(f"/codelab/exercises/{ex['id']}/grade", json={"code": "print(1)"}, headers=HEADERS)
        assert g.status_code == 200, g.text
    kinds = [a["kind"] for a in study.detail(s["id"])["activities"]]
    assert kinds.count("lab_submitted") == 2 and kinds.count("lab_graded") == 1
    assert current(study)["exercises_done"] == 1 and current(study)["performance"] == g.json()["score"]


def test_score_formula():
    r = compute_score(planned_seconds=3000, effective_seconds=2400, plan_reading=True, plan_practice=True,
                      pages=5, page_goal=10, exercise_scores=[10.0, 6.0], exercise_goal=2)
    d = r["dimensions"]
    assert d["time"]["score"] == 8 and d["pages"]["score"] == 5
    assert d["exercises"]["score"] == pytest.approx(0.7 * 8 + 0.3 * 10)
    assert r["final"] == pytest.approx(round(8 * .3 + 5 * .3 + 8.6 * .4, 1))


def test_not_applicable_dimensions_redistribute_weight():
    reading = compute_score(planned_seconds=600, effective_seconds=600, plan_reading=True, plan_practice=False,
                            pages=1, page_goal=2, exercise_scores=[], exercise_goal=None)
    assert reading["dimensions"]["exercises"]["applicable"] is False
    assert reading["dimensions"]["time"]["weight"] == pytest.approx(0.5) and reading["final"] == 7.5
    only_time = compute_score(planned_seconds=600, effective_seconds=9000, plan_reading=False, plan_practice=False,
                              pages=0, page_goal=None, exercise_scores=[], exercise_goal=None)
    assert only_time["final"] == 10
    none_done = compute_score(planned_seconds=600, effective_seconds=600, plan_reading=False, plan_practice=True,
                              pages=0, page_goal=None, exercise_scores=[], exercise_goal=1)
    assert none_done["dimensions"]["exercises"]["score"] == 0


def test_page_goal_follows_material_density():
    dense, _ = estimate_page_goal(3600, False, 500, 3000)
    light, _ = estimate_page_goal(3600, False, 500, 300)
    assert dense == 18 and light == 120
    assert estimate_page_goal(3600, False, 7, 300)[0] == 7


def test_dashboard_history_and_charts(client, study, clock):
    first = start(client, planned_minutes=10)
    advance(study, clock, 600)
    second = start(client, planned_minutes=30)
    advance(study, clock, 300)
    study.finish(second["id"])
    clock.now = datetime(2026, 12, 4, 9, 0).timestamp()
    third = start(client, planned_minutes=5)
    advance(study, clock, 120)
    study.finish(third["id"])
    d = client.get("/study/dashboard?days=7", headers=HEADERS).json()
    assert (d["today_seconds"], d["week_seconds"], d["streak"]) == (120, 1020, 2)
    assert (d["completed"], d["stopped"]) == (1, 2)
    assert len(d["series"]) == 7 and d["series"][-2]["seconds"] == 900
    assert [g["session_id"] for g in d["series"][-2]["grades"]] == [first["id"], second["id"]]
    assert d["series"][-2]["average"] is not None and d["best_score"] >= d["average_score"]
    assert [x["id"] for x in d["sessions"]] == [third["id"], second["id"], first["id"]]
    assert len(client.get("/study/dashboard?days=0", headers=HEADERS).json()["series"]) == 2


def test_midnight_splits_hours(client, study, clock):
    clock.now = datetime(2026, 12, 3, 23, 59, 0).timestamp()
    start(client, planned_minutes=10)
    advance(study, clock, 120)
    series = study.dashboard(7)["series"]
    assert series[-2]["seconds"] == 60 and series[-1]["seconds"] == 60
