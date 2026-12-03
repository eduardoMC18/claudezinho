"""Exercícios gerados pela IA: gerar questão e enviar resposta (objetiva ou discursiva)."""

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from app.api.auth import require_token
from app.api.study import record, running_session
from app.domain.models import ChatError
from app.providers.base import ProviderError
from app.services.exercises import ExerciseService, public_exercise

router = APIRouter(prefix="/exercises", dependencies=[Depends(require_token)])

_STATUS_BY_KIND = {"not_found": 404, "already_answered": 409}
# Falhas do serviço de IA (e respostas fora do formato) viram 502: o problema não é do pedido.
_UPSTREAM_KINDS = {"invalid_response"}


class GenerateRequest(BaseModel):
    kind: str  # objective | subjective


class AnswerRequest(BaseModel):
    option: str | None = None   # objetiva: id da alternativa ("a".."d")
    text: str | None = None     # discursiva: resposta escrita


def _service(request: Request) -> ExerciseService:
    return request.app.state.exercises


def _http(kind: str, message: str) -> HTTPException:
    code = 502 if kind in _UPSTREAM_KINDS else _STATUS_BY_KIND.get(kind, 400)
    return HTTPException(code, {"kind": kind, "message": message})


@router.post("/generate")
def generate(body: GenerateRequest, request: Request) -> dict:
    session_id = running_session(request)
    try:
        exercise, references = _service(request).generate(body.kind)
    except ChatError as exc:
        raise _http(exc.kind, exc.message) from exc
    except ProviderError as exc:
        raise HTTPException(502, {"kind": exc.kind, "message": exc.message}) from exc
    record(request, session_id, "exercise_started", exercise.id, title=exercise.draft.statement,
           detail={"exercise_id": exercise.id, "type": exercise.kind})
    return public_exercise(exercise)


@router.post("/{exercise_id}/answer")
def answer(exercise_id: str, body: AnswerRequest, request: Request) -> dict:
    session_id = running_session(request)
    try:
        result = _service(request).answer(exercise_id, body.option, body.text)
    except ChatError as exc:
        raise _http(exc.kind, exc.message) from exc
    except ProviderError as exc:
        raise HTTPException(502, {"kind": exc.kind, "message": exc.message}) from exc
    objective = result["kind"] == "objective"
    score = (10.0 if result["correct"] else 0.0) if objective else result["score"]
    record(request, session_id, "exercise_done", exercise_id, score=score,
           title="Exercício objetivo" if objective else "Exercício discursivo",
           detail={"exercise_id": exercise_id, "type": result["kind"],
                   "outcome": ("acerto" if result["correct"] else "erro") if objective else result["verdict"]})
    return result
