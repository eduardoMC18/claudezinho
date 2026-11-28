"""Laboratório de Código: disponibilidade, desafios, correção, dicas, solução e histórico."""

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.api.auth import require_token
from app.domain.models import ChatError
from app.providers.base import ProviderError
from app.services.codelab import CodeLabService

router = APIRouter(prefix="/codelab", dependencies=[Depends(require_token)])

_STATUS = {"not_found": 404, "invalid_response": 502, "too_long": 413}
_UNAVAILABLE = {"no_documents", "indexing", "no_text", "not_programming"}


class GenerateRequest(BaseModel):
    language: str | None = Field(default=None, max_length=40)


class CodeRequest(BaseModel):
    code: str = Field(max_length=40000)


def _svc(request: Request) -> CodeLabService:
    return request.app.state.codelab


def _call(fn):
    try:
        return fn()
    except ChatError as exc:
        code = 409 if exc.kind in _UNAVAILABLE else _STATUS.get(exc.kind, 400)
        raise HTTPException(code, {"kind": exc.kind, "message": exc.message}) from exc
    except ProviderError as exc:
        raise HTTPException(502, {"kind": exc.kind, "message": exc.message}) from exc


@router.get("/status")
def status(request: Request) -> dict:
    return _svc(request).status()


@router.post("/exercises")
def generate(body: GenerateRequest, request: Request) -> dict:
    return _call(lambda: _svc(request).generate(body.language))


@router.get("/exercises")
def history(request: Request) -> list[dict]:
    return _svc(request).history()


@router.get("/exercises/{exercise_id}")
def get_exercise(exercise_id: str, request: Request) -> dict:
    return _call(lambda: _svc(request).get(exercise_id))


@router.put("/exercises/{exercise_id}/code", status_code=204)
def save_code(exercise_id: str, body: CodeRequest, request: Request) -> None:
    _call(lambda: _svc(request).save_code(exercise_id, body.code))


@router.post("/exercises/{exercise_id}/grade")
def grade(exercise_id: str, body: CodeRequest, request: Request) -> dict:
    return _call(lambda: _svc(request).grade(exercise_id, body.code))


@router.post("/exercises/{exercise_id}/hint")
def hint(exercise_id: str, request: Request) -> dict:
    return _call(lambda: _svc(request).hint(exercise_id))


@router.post("/exercises/{exercise_id}/solution")
def solution(exercise_id: str, request: Request) -> dict:
    return _call(lambda: _svc(request).solution(exercise_id))


@router.delete("/exercises/{exercise_id}", status_code=204)
def delete(exercise_id: str, request: Request) -> None:
    _call(lambda: _svc(request).delete(exercise_id))
