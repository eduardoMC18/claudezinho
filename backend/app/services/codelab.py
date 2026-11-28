"""Laboratório de Código: desafios de programação a partir dos PDFs, correção com observações por linha,
dicas progressivas, solução de referência e histórico.

Reaproveita o que já existe: trechos indexados (FTS5) dos documentos do Leitor, `build_context` (rótulos "A p.12"),
validação de referências, Gemini com troca automática de modelo quando sobrecarregado e o banco SQLite. O código do
aluno NUNCA é executado (análise estática pela IA) e nunca é alterado pelo backend.
"""

import logging
import random
import threading
import uuid


from app.domain.models import STATUS_PROCESSING, STATUS_READY, ChatError, Document
from app.infra.codelab_repo import CodeLabRepository, LabRow
from app.infra.conversations_repo import now_iso
from app.infra.documents_repo import DocumentRepository
from app.providers.base import CompletionRequest, Finished, ProviderMessage, TextDelta, Usage
from app.providers.catalog import ChatTuning, ModelInfo
from app.services import codelab_prompts as prompts
from app.services.ai_settings import AiSettingsService, ResolvedProvider
from app.services.citations import allowed_citations
from app.services.code_detection import (
    ProgrammingProfile, analyze, chunk_code_score, language_label, normalize_language,
)
from app.services.codelab_schema import (
    KINDS, STATUS_VALUE, ExerciseFormatError, LabExerciseDraft, LabGradeDraft, LabSolutionDraft,
    clip_annotations, complete_results,
)
from app.services.context import ContextResult, build_context
from app.services.exercise_schema import parse_draft, resolve_references
from app.services.fallback import ModelSwitch, stream_with_fallback
from app.services.retrieval import RetrievedChunk, Retriever
from app.services.workspace import WorkspaceService

log = logging.getLogger(__name__)

LAB_PROVIDER = "gemini"           # mesmo provedor e chave dos exercícios
SAMPLE_PER_DOCUMENT = 120          # trechos espalhados lidos para a detecção
CHUNKS_PER_DOCUMENT = 7            # trechos enviados à IA na geração
MAX_ATTEMPTS = 2                   # resposta fora do formato: pede de novo uma vez
MAX_CODE_CHARS = 20000
MAX_CODE_LINES = 800
HINTS = 3


class CodeLabError(ChatError):
    pass


def _usage_dict(model: ModelInfo, usage: Usage) -> dict:
    return {"input_tokens": usage.input_tokens, "output_tokens": usage.output_tokens,
            "cost_usd": model.cost_usd(usage.input_tokens, usage.output_tokens)}


def _sum_usage(a: dict, b: dict) -> dict:
    cost = None if a["cost_usd"] is None or b["cost_usd"] is None else a["cost_usd"] + b["cost_usd"]
    return {"input_tokens": a["input_tokens"] + b["input_tokens"],
            "output_tokens": a["output_tokens"] + b["output_tokens"], "cost_usd": cost}


def _chunk_to_dict(c: RetrievedChunk) -> dict:
    return {"chunk_id": c.chunk_id, "document_id": c.document_id, "slot": c.slot, "file_name": c.file_name,
            "page": c.page, "text": c.text}


def _chunk_from_dict(d: dict) -> RetrievedChunk:
    return RetrievedChunk(d["chunk_id"], d["document_id"], d["slot"], d["file_name"], d["page"], d["text"], 0.0)


class CodeLabService:
    def __init__(self, workspace: WorkspaceService, repo: DocumentRepository, lab: CodeLabRepository,
                 retriever: Retriever, ai: AiSettingsService, tuning: ChatTuning,
                 rng: random.Random | None = None) -> None:
        self._workspace = workspace
        self._repo = repo
        self._lab = lab
        self._retriever = retriever
        self._ai = ai
        self._tuning = tuning
        self._rng = rng or random.Random()
        self._cache: tuple[tuple, ProgrammingProfile] | None = None
        self._lock = threading.Lock()

    # ------------------------------------------------------------------ disponibilidade

    def status(self) -> dict:
        """O laboratório acompanha os PDFs do Leitor: é reavaliado sempre que eles mudam."""
        documents = [d for d in self._workspace.get_slots().values() if d is not None]
        docs = [{"slot": d.slot, "name": d.name, "status": d.status} for d in documents]
        if not documents:
            return {"available": False, "state": "no_documents", "documents": docs, "profile": None,
                    "message": "Carregue no Leitor de PDFs os PDFs de uma matéria de programação para usar o "
                               "Laboratório de Código."}
        if any(d.status == STATUS_PROCESSING for d in documents):
            return {"available": False, "state": "indexing", "documents": docs, "profile": None,
                    "message": "Aguarde a indexação dos PDFs terminar; depois o conteúdo será analisado."}
        ready = [d for d in documents if d.status == STATUS_READY]
        if not ready:
            return {"available": False, "state": "no_text", "documents": docs, "profile": None,
                    "message": "Os PDFs carregados não têm texto pesquisável (parecem escaneados)."}
        profile = self._profile(ready)
        return {"available": profile.is_programming, "state": "ready" if profile.is_programming else "not_programming",
                "documents": docs, "profile": profile.to_dict(), "message": profile.reason}

    def _profile(self, ready: list[Document]) -> ProgrammingProfile:
        key = tuple((d.id, d.sha256, d.status) for d in sorted(ready, key=lambda d: d.slot))
        with self._lock:
            if self._cache and self._cache[0] == key:
                return self._cache[1]
        samples = [(d.slot, d.name, r.page, r.text) for d in ready
                   for r in self._repo.spread_chunks(d.id, SAMPLE_PER_DOCUMENT)]
        profile = analyze(samples)
        with self._lock:
            self._cache = (key, profile)
        return profile

    def _ready_profile(self) -> tuple[list[Document], ProgrammingProfile]:
        st = self.status()
        if not st["available"]:
            raise CodeLabError(st["state"], st["message"])
        ready = [d for d in self._workspace.get_slots().values() if d is not None and d.status == STATUS_READY]
        return ready, self._profile(ready)

    # ------------------------------------------------------------------ geração

    def generate(self, language: str | None = None) -> dict:
        documents, profile = self._ready_profile()
        allowed_langs = [l["id"] for l in profile.languages]
        chosen = None
        if language:
            chosen = normalize_language(language)
            if chosen is None or (allowed_langs and chosen not in allowed_langs):
                raise CodeLabError("bad_language", "Essa linguagem não aparece nos PDFs carregados. Escolha uma das "
                                                   "linguagens identificadas no material.")
        elif allowed_langs:
            chosen = allowed_langs[0]
        label = language_label(chosen) if chosen else ("a linguagem usada nos exemplos do material (se ele for "
                                                       "independente de linguagem, Python)")
        resolved = self._ai.resolve(LAB_PROVIDER, None)
        context = self._generation_context(documents)
        allowed = allowed_citations(context.chunks)
        recent = self._lab.recent_titles()
        kind = self._pick_kind(profile, chosen, [k for _, k in recent])
        turn = prompts.build_generate_turn(context.text, profile.to_dict(), label, kind, [t for t, _ in recent])

        def validate(draft: LabExerciseDraft) -> None:
            lang = normalize_language(draft.language)
            if chosen and lang != chosen:
                raise ExerciseFormatError(f"a linguagem deve ser {language_label(chosen)}, veio {draft.language}")
            if not resolve_references(draft.references, allowed)[0]:
                raise ExerciseFormatError("nenhuma referência válida aos trechos enviados")

        draft, usage, model = self._ask(resolved, prompts.SYSTEM_GENERATE, turn, LabExerciseDraft, validate)
        references, _ = resolve_references(draft.references, allowed)
        lang_id = normalize_language(draft.language) or chosen or draft.language.lower()
        exercise = {
            "title": draft.title, "description": draft.description, "objective": draft.objective,
            "language": lang_id, "language_label": language_label(lang_id), "technologies": draft.technologies,
            "difficulty": draft.difficulty, "kind": draft.kind, "requirements": draft.requirements,
            "constraints": draft.constraints, "examples": [e.model_dump() for e in draft.examples],
            "usage_example": draft.usage_example, "criteria": [c.model_dump() for c in draft.criteria],
            "starter_code": draft.starter_code,
        }
        now = now_iso()
        row = LabRow(
            id=uuid.uuid4().hex, created_at=now, updated_at=now, title=draft.title, language=lang_id,
            difficulty=draft.difficulty, kind=draft.kind, subject=" e ".join(d.name for d in documents),
            exercise=exercise, hints=draft.hints[:HINTS], hints_revealed=0,
            references=[c.to_dict() for c in references], context=[_chunk_to_dict(c) for c in context.chunks],
            code=draft.starter_code, solution=None, best_score=None, model=model.id, usage=usage,
        )
        self._lab.add(row)
        return self.get(row.id)

    def _generation_context(self, documents: list[Document]) -> ContextResult:
        """Trechos mais "de programação" de cada PDF (código, exemplos, atividades), com um pouco de sorte para variar."""
        per_slot: dict[str, list[RetrievedChunk]] = {}
        for doc in documents:
            rows = self._repo.spread_chunks(doc.id, SAMPLE_PER_DOCUMENT)
            scored = sorted(rows, key=lambda r: -(chunk_code_score(r.text) + self._rng.random() * 3))
            picked = sorted(scored[:CHUNKS_PER_DOCUMENT], key=lambda r: (r.page, r.ord))
            per_slot[doc.slot] = [RetrievedChunk(r.id, doc.id, doc.slot, doc.name, r.page, r.text, 0.0) for r in picked]
        context = build_context(per_slot, documents, self._tuning.context_token_budget)
        if not context.chunks:
            raise CodeLabError("no_text", "Não foi possível ler texto dos documentos carregados.")
        return context

    def _pick_kind(self, profile: ProgrammingProfile, language: str | None, recent: list[str]) -> str:
        concepts = set(profile.concepts)
        options = ["função", "algoritmo", "correção de bug"]
        if language == "sql":
            options = ["consulta SQL", "consulta SQL", "correção de bug"]
        else:
            if concepts & {"estruturas de dados", "pilha", "fila", "lista encadeada", "árvore", "grafo"}:
                options.append("estrutura de dados")
            if concepts & {"orientação a objetos", "classes e objetos", "herança", "polimorfismo", "encapsulamento"}:
                options.append("classe")
            if profile.frameworks or concepts & {"APIs REST", "rotas e middlewares", "HTTP"}:
                options += ["rota/API", "integração"]
            if "banco de dados" in concepts or "consultas SQL" in concepts:
                options.append("consulta SQL" if language in (None, "sql") else "integração")
        fresh = [k for k in options if k not in recent[:3]] or options
        return self._rng.choice(fresh)

    # ------------------------------------------------------------------ consulta / histórico

    def get(self, exercise_id: str) -> dict:
        row = self._row(exercise_id)
        subs = self._lab.submissions(exercise_id)
        return {
            "id": row.id, "created_at": row.created_at, "updated_at": row.updated_at, "subject": row.subject,
            **row.exercise, "references": row.references, "code": row.code,
            "hints": row.hints[: row.hints_revealed], "hints_total": len(row.hints),
            "solution": row.solution, "best_score": row.best_score, "model": row.model, "usage": row.usage,
            "submissions": [{"id": s["id"], "created_at": s["created_at"], "score": s["score"]} for s in subs],
            "last_grade": ({**subs[-1]["grade"], "submission_id": subs[-1]["id"], "code": subs[-1]["code"],
                            "created_at": subs[-1]["created_at"]} if subs else None),
        }

    def history(self) -> list[dict]:
        return self._lab.all()

    def save_code(self, exercise_id: str, code: str) -> None:
        self._row(exercise_id)
        self._check_code(code, allow_empty=True)
        self._lab.save_code(exercise_id, code)

    def delete(self, exercise_id: str) -> None:
        if not self._lab.delete(exercise_id):
            raise CodeLabError("not_found", "Exercício não encontrado.")

    def _row(self, exercise_id: str) -> LabRow:
        row = self._lab.get(exercise_id)
        if row is None:
            raise CodeLabError("not_found", "Exercício não encontrado.")
        return row

    @staticmethod
    def _check_code(code: str, allow_empty: bool = False) -> None:
        if len(code) > MAX_CODE_CHARS or code.count("\n") + 1 > MAX_CODE_LINES:
            raise CodeLabError("too_long", f"O código é longo demais (máximo {MAX_CODE_LINES} linhas / "
                                           f"{MAX_CODE_CHARS} caracteres).")
        if not allow_empty and not code.strip():
            raise CodeLabError("empty_code", "Escreva seu código no editor antes de pedir a correção.")

    # ------------------------------------------------------------------ dicas

    def hint(self, exercise_id: str) -> dict:
        row = self._row(exercise_id)
        revealed = min(row.hints_revealed + 1, len(row.hints))
        if revealed != row.hints_revealed:
            self._lab.reveal_hint(exercise_id, revealed)
        return {"hints": row.hints[:revealed], "hints_total": len(row.hints)}

    # ------------------------------------------------------------------ correção

    def grade(self, exercise_id: str, code: str) -> dict:
        row = self._row(exercise_id)
        self._check_code(code)
        exercise = row.exercise
        resolved = self._ai.resolve(LAB_PROVIDER, None)
        context = self._stored_context(row, f"{exercise['title']} {exercise['description']}")
        allowed = allowed_citations(context.chunks)
        n_req, n_crit = len(exercise["requirements"]), len(exercise["criteria"])
        turn = prompts.build_grade_turn(context.text, exercise, code)

        def validate(draft: LabGradeDraft) -> None:
            complete_results(draft.requirements, n_req, "requisitos")
            complete_results(draft.criteria, n_crit, "critérios")

        draft, usage, model = self._ask(resolved, prompts.SYSTEM_GRADE, turn, LabGradeDraft, validate)
        requirements = complete_results(draft.requirements, n_req, "requisitos")
        criteria = complete_results(draft.criteria, n_crit, "critérios")
        line_count = code.count("\n") + 1
        annotations, dropped = clip_annotations(draft.annotations, line_count)
        weights = [c["weight"] for c in exercise["criteria"]]
        # nota = média ponderada dos critérios do enunciado (atendido 1, parcial 0,5, não atendido 0)
        score = round(10 * sum(w * STATUS_VALUE[r.status] for w, r in zip(weights, criteria)) / sum(weights), 1)
        req_pct = round(100 * sum(STATUS_VALUE[r.status] for r in requirements) / n_req)
        references, _ = resolve_references(draft.references, allowed)
        grade = {
            "score": score, "requirements_pct": req_pct, "summary": draft.summary,
            "requirements": [{"index": r.index, "text": exercise["requirements"][r.index - 1], "status": r.status,
                              "comment": r.comment} for r in requirements],
            "criteria": [{"index": r.index, "text": exercise["criteria"][r.index - 1]["text"],
                          "weight": exercise["criteria"][r.index - 1]["weight"], "status": r.status,
                          "comment": r.comment} for r in criteria],
            "positives": draft.positives, "errors": draft.errors, "suggestions": draft.suggestions,
            "explanations": draft.explanations,
            "annotations": [a.model_dump() for a in annotations], "dropped_annotations": dropped,
            "references": [c.to_dict() for c in references] or row.references,
            "line_count": line_count, "model": model.id, "usage": usage,
        }
        submission_id = uuid.uuid4().hex
        self._lab.add_submission(submission_id, exercise_id, code, grade, score)  # o código é guardado como veio
        return {**grade, "submission_id": submission_id, "code": code, "created_at": now_iso()}

    def _stored_context(self, row: LabRow, query: str) -> ContextResult:
        per_slot: dict[str, list[RetrievedChunk]] = {}
        for d in row.context:
            chunk = _chunk_from_dict(d)
            per_slot.setdefault(chunk.slot, []).append(chunk)
        documents = [d for d in self._workspace.get_slots().values() if d is not None and d.status == STATUS_READY]
        same_docs = [d for d in documents if any(c["document_id"] == d.id for c in row.context)]
        if same_docs:  # os mesmos PDFs ainda abertos: acrescenta trechos parecidos com o enunciado
            seen = {c["chunk_id"] for c in row.context}
            for slot, chunks in self._retriever.retrieve(query, same_docs, 3, None).items():
                per_slot.setdefault(slot, []).extend(c for c in chunks if c.chunk_id not in seen)
        docs_for_header = same_docs or documents
        return build_context(per_slot, docs_for_header, self._tuning.context_token_budget)

    # ------------------------------------------------------------------ solução de referência

    def solution(self, exercise_id: str) -> dict:
        row = self._row(exercise_id)
        if row.solution:
            return row.solution
        resolved = self._ai.resolve(LAB_PROVIDER, None)
        context = self._stored_context(row, f"{row.exercise['title']} {row.exercise['description']}")
        starter = (row.exercise.get("starter_code") or "").strip()

        def validate(draft: LabSolutionDraft) -> None:
            if draft.code.strip() == starter:
                raise ExerciseFormatError("a solução é igual ao código inicial")

        draft, usage, model = self._ask(resolved, prompts.SYSTEM_SOLUTION,
                                        prompts.build_solution_turn(context.text, row.exercise), LabSolutionDraft,
                                        validate)
        solution = {"code": draft.code, "explanation": draft.explanation, "decisions": draft.decisions,
                    "language": row.language, "model": model.id, "usage": usage, "created_at": now_iso()}
        self._lab.save_solution(exercise_id, solution)
        return solution

    # ------------------------------------------------------------------ IA

    def _ask(self, resolved: ResolvedProvider, system: str, turn: str, schema, validate):
        total = {"input_tokens": 0, "output_tokens": 0, "cost_usd": 0.0}
        problem = ""
        model = resolved.model
        for attempt in range(MAX_ATTEMPTS):
            text_turn = turn if not problem else (
                f"{turn}\n\nA resposta anterior foi rejeitada ({problem}). Responda de novo, só com o JSON válido "
                "no formato pedido.")
            request = CompletionRequest(model=resolved.model.id, system=system,
                                        messages=[ProviderMessage("user", text_turn)],
                                        max_tokens=resolved.model.max_output_tokens, effort=resolved.model.effort,
                                        refusal_fallback=resolved.model.refusal_fallback, json_mode=True)
            parts: list[str] = []
            usage, truncated = Usage(), False
            for event in stream_with_fallback(resolved, request, threading.Event()):
                if isinstance(event, ModelSwitch):
                    model = event.model
                elif isinstance(event, TextDelta):
                    parts.append(event.text)
                elif isinstance(event, Finished):
                    usage, truncated = event.usage, event.truncated
            total = _sum_usage(total, _usage_dict(model, usage))
            try:
                if truncated:
                    raise ExerciseFormatError("a resposta foi cortada por limite de tamanho")
                draft = parse_draft(schema, "".join(parts))
                validate(draft)
                return draft, total, model
            except ExerciseFormatError as exc:
                problem = str(exc)
                log.warning("Laboratório: resposta inválida (tentativa %d): %s", attempt + 1, problem)
        raise CodeLabError("invalid_response", "A IA devolveu uma resposta fora do formato esperado. "
                                               "Tente de novo em instantes; nada foi alterado no seu código.")



