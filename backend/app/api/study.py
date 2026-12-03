"""Painel de Estudos: sessões, sinal de vida (com páginas vistas), painel e detalhes."""

import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.api.auth import require_token
from app.services.study import StudyError, StudyService

log = logging.getLogger(__name__)
router = APIRouter(prefix="/study", dependencies=[Depends(require_token)])
_STATUS = {"not_found": 404, "already_active": 409, "finished": 409}


class StartRequest(BaseModel):
    planned_minutes: float
    name: str = Field(default="", max_length=120)
    subject: str = Field(default="", max_length=120)
    document_ids: list[str] | None = None
    reading: bool | None = None
    practice: bool | None = None
    page_goal: int | None = Field(default=None, ge=1, le=100000)
    exercise_goal: int | None = Field(default=None, ge=1, le=1000)


class PageView(BaseModel):
    document_id: str
    page: int
    seconds: float


class Heartbeat(BaseModel):
    batch_id: str | None = Field(default=None, max_length=64)
    pages: list[PageView] = Field(default_factory=list, max_length=200)


class Preferences(BaseModel):
    min_page_seconds: int


def _svc(request: Request) -> StudyService:
    return request.app.state.study


def _call(fn):
    try:
        return fn()
    except StudyError as exc:
        raise HTTPException(_STATUS.get(exc.kind, 400), {"kind": exc.kind, "message": exc.message}) from exc


def running_session(request: Request) -> str | None:
    """Para as outras rotas: sessão rodando agora. Uma falha aqui nunca atrapalha o exercício."""
    try:
        return _svc(request).running_session_id()
    except Exception:  # noqa: BLE001
        log.exception("Painel de Estudos: não foi possível consultar a sessão ativa")
        return None


def record(request: Request, session_id: str | None, kind: str, ref: str, **extra) -> None:
    try:
        _svc(request).record(session_id, kind, ref, **extra)
    except Exception:  # noqa: BLE001
        log.exception("Painel de Estudos: atividade não registrada")


@router.get("/state")
def state(request: Request) -> dict:
    return _svc(request).state()


@router.post("/heartbeat")
def heartbeat(body: Heartbeat, request: Request) -> dict:
    return _svc(request).heartbeat(body.batch_id, [p.model_dump() for p in body.pages])


@router.post("/sessions")
def start(body: StartRequest, request: Request) -> dict:
    return _call(lambda: _svc(request).start(**body.model_dump()))


@router.get("/sessions/{session_id}")
def detail(session_id: str, request: Request) -> dict:
    return _call(lambda: _svc(request).detail(session_id))


@router.post("/sessions/{session_id}/pause")
def pause(session_id: str, request: Request) -> dict:
    return _call(lambda: _svc(request).pause(session_id))


@router.post("/sessions/{session_id}/resume")
def resume(session_id: str, request: Request) -> dict:
    return _call(lambda: _svc(request).resume(session_id))


@router.post("/sessions/{session_id}/finish")
def finish(session_id: str, request: Request) -> dict:
    return _call(lambda: _svc(request).finish(session_id))


@router.post("/sessions/{session_id}/seen", status_code=204)
def seen(session_id: str, request: Request) -> None:
    _svc(request).acknowledge(session_id)


@router.get("/dashboard")
def dashboard(request: Request, days: int = 7) -> dict:
    return _svc(request).dashboard(days if days in (7, 30, 90, 0) else 7)


@router.put("/preferences")
def preferences(body: Preferences, request: Request) -> dict:
    return {"min_page_seconds": _svc(request).set_min_page_seconds(body.min_page_seconds)}
