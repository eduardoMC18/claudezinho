"""Painel de Estudos: casos de borda (relógio falso).

Os últimos testes são regressões de defeitos encontrados pelo QA e já corrigidos.
"""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from tests.conftest import HEADERS, build_app
from tests.test_study import advance, clock, current, load, start, study  # noqa: F401  (fixtures)


# ---------------------------------------------------------------- comportamento que está correto

@pytest.mark.parametrize("minutes", [0, 0.5, 1441, -10])
def test_duration_out_of_range_is_rejected(client, study, minutes):
    r = client.post("/study/sessions", json={"planned_minutes": minutes}, headers=HEADERS)
    assert r.status_code == 400 and r.json()["detail"]["kind"] == "bad_duration"
    assert current(study) is None


@pytest.mark.parametrize("minutes", [1, 1440])
def test_duration_limits_are_accepted(client, study, minutes):
    assert start(client, planned_minutes=minutes)["planned_seconds"] == minutes * 60


def test_repeated_commands_and_resume_after_finish(client, study, clock):
    s = start(client)
    advance(study, clock, 20)
    study.pause(s["id"])
    study.pause(s["id"])
    study.resume(s["id"])
    study.resume(s["id"])
    advance(study, clock, 20)
    assert current(study)["effective_seconds"] == pytest.approx(40)
    study.finish(s["id"])
    r = client.post(f"/study/sessions/{s['id']}/resume", headers=HEADERS)
    assert r.status_code == 409 and r.json()["detail"]["kind"] == "finished"
    assert client.post(f"/study/sessions/{s['id']}/pause", headers=HEADERS).json()["status"] == "stopped"


def test_recovered_session_can_be_resumed_and_finished(client, study, clock, db_path, secrets, fake_anthropic):
    s = start(client)
    advance(study, clock, 90)
    clock.now += 86400  # app fechado de um dia para o outro
    reopened = TestClient(build_app(db_path, secrets, fake_anthropic)).app.state.study
    reopened.clock = clock
    reopened.resume(s["id"])
    advance(reopened, clock, 30)
    done = reopened.finish(s["id"])
    assert done["effective_seconds"] == pytest.approx(120) and done["status"] == "stopped"


def test_empty_dashboard(client, study):
    for days in (7, 30, 90, 0):
        d = client.get(f"/study/dashboard?days={days}", headers=HEADERS).json()
        assert d["sessions"] == [] and d["average_score"] is None and d["streak"] == 0
        assert len(d["series"]) == (days or 1)


def test_period_filter_boundaries(client, study, clock):
    today = datetime(2026, 12, 4, 12, 0)
    ids = {}
    for label, day in (("d91", datetime(2026, 9, 4, 12)), ("d31", datetime(2026, 11, 4, 12)),
                       ("d7", datetime(2026, 11, 28, 12))):
        clock.now = day.timestamp()
        s = start(client, planned_minutes=1)
        advance(study, clock, 60)
        ids[label] = s["id"]
    clock.now = today.timestamp()

    def listed(days):
        return {x["id"] for x in study.dashboard(days)["sessions"]}

    assert listed(7) == {ids["d7"]}
    assert listed(30) == {ids["d7"]}
    assert listed(90) == {ids["d7"], ids["d31"]}
    assert listed(0) == set(ids.values())


def test_paused_session_keeps_open_pause_in_detail(client, study, clock):
    s = start(client)
    advance(study, clock, 60)
    study.pause(s["id"])
    assert [p["to"] for p in study.detail(s["id"])["pauses"]] == [None]


# ---------------------------------------------------------------- regressões corrigidas

def test_finishing_while_paused_keeps_the_last_pause(client, study, clock):
    s = start(client)
    advance(study, clock, 60)
    study.pause(s["id"])
    clock.now += 600
    study.finish(s["id"])
    detail = study.detail(s["id"])
    assert len(detail["pauses"]) == 1
    assert any(e["kind"] == "paused" for e in detail["timeline"])


def test_all_period_includes_oldest_session_with_zero_length(client, study, clock, db_path, secrets, fake_anthropic):
    s = start(client)  # app fechado antes do primeiro sinal de vida: trecho de duração zero
    clock.now += 86400
    reopened = TestClient(build_app(db_path, secrets, fake_anthropic)).app.state.study
    reopened.clock = clock
    reopened.finish(s["id"])
    assert [x["id"] for x in reopened.dashboard(7)["sessions"]] == [s["id"]]
    assert [x["id"] for x in reopened.dashboard(0)["sessions"]] == [s["id"]]


def test_session_with_time_inside_period_is_listed(client, study, clock):
    clock.now = datetime(2026, 11, 27, 23, 50).timestamp()  # 7 dias antes de 04/12 começa em 28/11
    s = start(client, planned_minutes=30)
    advance(study, clock, 1200)  # 10 min no dia 28
    study.finish(s["id"])
    clock.now = datetime(2026, 12, 4, 12, 0).timestamp()
    d = study.dashboard(7)
    assert d["series"][0]["seconds"] == 600
    assert [x["id"] for x in d["sessions"]] == [s["id"]]
    # a nota aparece no gráfico (primeiro dia do período), de acordo com a média do Resumo
    assert [g["session_id"] for g in d["series"][0]["grades"]] == [s["id"]]
    assert d["series"][0]["average"] == d["average_score"]


def test_pages_seen_in_the_last_seconds_before_the_deadline_count(client, study, clock, make_pdf):
    a = load(client, make_pdf, "A", "a.pdf")
    s = start(client, planned_minutes=1)
    advance(study, clock, 60, [(a, 1)])  # a página ficou à vista os 60 s; o último lote chega no prazo
    assert study.detail(s["id"])["pages"][0]["seconds"] == 60


def test_reloaded_same_file_is_one_document_in_detail(client, study, clock, make_pdf):
    path = str(make_pdf("mesmo.pdf", 3))
    first = client.put("/workspace/slots/A", json={"path": path}, headers=HEADERS).json()["id"]
    s = start(client)
    advance(study, clock, 15, [(first, 1)])
    client.delete("/workspace/slots/A", headers=HEADERS)
    second = client.put("/workspace/slots/A", json={"path": path}, headers=HEADERS).json()["id"]
    advance(study, clock, 15, [(second, 2)])
    assert len({p["document_id"] for p in study.detail(s["id"])["pages"]}) == 1


def test_late_batch_does_not_count_time_after_the_deadline(client, study, clock, make_pdf):
    a = load(client, make_pdf, "A", "a.pdf")
    s = start(client, planned_minutes=1)
    advance(study, clock, 55)
    clock.now += 40  # o último lote só chega bem depois do prazo
    study.heartbeat("atrasado", [{"document_id": a, "page": 1, "seconds": 40}])
    detail = study.detail(s["id"])
    assert detail["status"] == "completed" and detail["pages"][0]["seconds"] <= 7
    assert all(e["at"] <= detail["ended_at"] for e in detail["timeline"])
