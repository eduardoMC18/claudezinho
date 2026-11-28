"""JSON que o Gemini devolve no Laboratório de Código (exercício, correção, solução) e sua validação.

Nada vindo do modelo chega à interface sem passar por aqui. Problemas viram `ExerciseFormatError` (o serviço pede de
novo uma vez). Linhas das observações são conferidas contra o código REAL do aluno (fora do intervalo: descartadas).
"""

from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, Field, field_validator, model_validator

from app.services.exercise_schema import ExerciseFormatError, _ref_to_text  # noqa: F401 (reexporta o erro)

Short = Annotated[str, Field(min_length=1, max_length=400)]
Text = Annotated[str, Field(min_length=1, max_length=4000)]
Code = Annotated[str, Field(max_length=20000)]

_DIFFICULTY = {
    "iniciante": "iniciante", "basico": "iniciante", "básico": "iniciante", "facil": "iniciante", "fácil": "iniciante",
    "easy": "iniciante", "beginner": "iniciante",
    "intermediario": "intermediário", "intermediário": "intermediário", "medio": "intermediário",
    "médio": "intermediário", "media": "intermediário", "média": "intermediário", "medium": "intermediário",
    "avancado": "avançado", "avançado": "avançado", "dificil": "avançado", "difícil": "avançado", "hard": "avançado",
}
KINDS = ("função", "algoritmo", "estrutura de dados", "classe", "rota/API", "consulta SQL", "correção de bug",
         "integração")


def _strip_fence(code: Any) -> Any:
    if not isinstance(code, str):
        return code
    text = code.strip("\n")
    if text.lstrip().startswith("```"):
        lines = text.strip().splitlines()
        lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        text = "\n".join(lines)
    return text


Ref = Annotated[str, BeforeValidator(_ref_to_text)]


class IoExample(BaseModel):
    input: Annotated[str, Field(max_length=1500)] = ""
    output: Annotated[str, Field(max_length=1500)] = ""
    explanation: Annotated[str, Field(max_length=800)] = ""


class Criterion(BaseModel):
    text: Short
    weight: int = Field(default=1, ge=1, le=5)


class LabExerciseDraft(BaseModel):
    title: Annotated[str, Field(min_length=5, max_length=140)]
    description: Annotated[str, Field(min_length=20, max_length=4000)]
    objective: Annotated[str, Field(min_length=5, max_length=600)]
    language: Short
    technologies: list[Short] = Field(default_factory=list, max_length=8)
    difficulty: str
    kind: Short
    requirements: list[Short] = Field(min_length=2, max_length=10)
    constraints: list[Short] = Field(default_factory=list, max_length=8)
    examples: list[IoExample] = Field(default_factory=list, max_length=5)
    usage_example: Annotated[str, BeforeValidator(_strip_fence), Field(max_length=3000)] = ""
    criteria: list[Criterion] = Field(min_length=2, max_length=10)
    starter_code: Annotated[str, BeforeValidator(_strip_fence), Field(max_length=8000)] = ""
    hints: list[Annotated[str, Field(min_length=5, max_length=1200)]] = Field(min_length=3, max_length=3)
    references: list[Ref] = Field(default_factory=list, max_length=8)

    @field_validator("difficulty", mode="before")
    @classmethod
    def _difficulty(cls, value: Any) -> str:
        key = str(value or "").strip().lower()
        if key not in _DIFFICULTY:
            raise ValueError("dificuldade deve ser iniciante, intermediário ou avançado")
        return _DIFFICULTY[key]

    @field_validator("criteria", mode="before")
    @classmethod
    def _criteria(cls, value: Any) -> Any:
        if isinstance(value, list):  # aceita lista de textos (peso 1)
            return [{"text": v} if isinstance(v, str) else v for v in value]
        return value


Status = Literal["met", "partial", "unmet"]
Severity = Literal["error", "warning", "suggestion", "correct"]
_STATUS = {"met": "met", "ok": "met", "atendido": "met", "cumprido": "met", "partial": "partial", "parcial": "partial",
           "unmet": "unmet", "not_met": "unmet", "nao_atendido": "unmet", "não atendido": "unmet", "missing": "unmet"}
_SEVERITY = {"error": "error", "erro": "error", "red": "error", "warning": "warning", "aviso": "warning",
             "yellow": "warning", "suggestion": "suggestion", "info": "suggestion", "sugestao": "suggestion",
             "sugestão": "suggestion", "blue": "suggestion", "correct": "correct", "correto": "correct",
             "good": "correct", "green": "correct", "success": "correct"}


class ItemResult(BaseModel):
    index: int = Field(ge=1, le=20)  # posição (1..n) do requisito/critério no enunciado
    status: Status
    comment: Annotated[str, Field(max_length=800)] = ""

    @field_validator("status", mode="before")
    @classmethod
    def _status(cls, value: Any) -> Any:
        return _STATUS.get(str(value or "").strip().lower(), value)


class Annotation(BaseModel):
    line: int = Field(ge=1)
    end_line: int | None = None
    severity: Severity
    title: Annotated[str, Field(min_length=1, max_length=160)]
    explanation: Annotated[str, Field(min_length=1, max_length=1500)]
    suggestion: Annotated[str, Field(max_length=1500)] = ""

    @field_validator("severity", mode="before")
    @classmethod
    def _severity(cls, value: Any) -> Any:
        return _SEVERITY.get(str(value or "").strip().lower(), value)

    @model_validator(mode="after")
    def _range(self) -> "Annotation":
        if self.end_line is None or self.end_line < self.line:
            self.end_line = self.line
        return self


class LabGradeDraft(BaseModel):
    summary: Text
    requirements: list[ItemResult] = Field(min_length=1, max_length=20)
    criteria: list[ItemResult] = Field(min_length=1, max_length=20)
    positives: list[Short] = Field(default_factory=list, max_length=10)
    errors: list[Short] = Field(default_factory=list, max_length=12)
    suggestions: list[Short] = Field(default_factory=list, max_length=10)
    explanations: list[Annotated[str, Field(max_length=1500)]] = Field(default_factory=list, max_length=8)
    annotations: list[Annotation] = Field(default_factory=list, max_length=40)
    references: list[Ref] = Field(default_factory=list, max_length=8)


class LabSolutionDraft(BaseModel):
    code: Annotated[str, BeforeValidator(_strip_fence), Field(min_length=5, max_length=20000)]
    explanation: Annotated[str, Field(min_length=10, max_length=4000)]
    decisions: list[Annotated[str, Field(max_length=800)]] = Field(default_factory=list, max_length=10)


STATUS_VALUE = {"met": 1.0, "partial": 0.5, "unmet": 0.0}


def complete_results(results: list[ItemResult], count: int, what: str) -> list[ItemResult]:
    """Um resultado por item, na ordem; índices fora do enunciado ou faltando são erro de formato."""
    by_index: dict[int, ItemResult] = {}
    for r in results:
        if r.index < 1 or r.index > count:
            raise ExerciseFormatError(f"{what}: índice {r.index} não existe (há {count})")
        by_index.setdefault(r.index, r)
    missing = [i for i in range(1, count + 1) if i not in by_index]
    if missing:
        raise ExerciseFormatError(f"{what}: faltou avaliar {missing}")
    return [by_index[i] for i in range(1, count + 1)]


def clip_annotations(annotations: list[Annotation], line_count: int) -> tuple[list[Annotation], int]:
    """Mantém só observações que apontam para linhas que existem no código do aluno."""
    kept: list[Annotation] = []
    dropped = 0
    for a in annotations:
        if a.line > line_count:
            dropped += 1
            continue
        a.end_line = min(a.end_line or a.line, line_count)
        kept.append(a)
    kept.sort(key=lambda a: (a.line, a.end_line))
    return kept, dropped
