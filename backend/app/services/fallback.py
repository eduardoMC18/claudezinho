"""Troca automática de modelo quando o escolhido está sobrecarregado.

O Gemini devolve 503 "high demand" em picos de uso, às vezes por vários minutos, mesmo depois das novas tentativas
do SDK. Em vez de desistir, tenta os modelos listados em `overload_fallback` (catalog.json), na ordem, desde que
nenhum texto tenha sido enviado ainda. Quem chama recebe `ModelSwitch` a cada troca, para registrar o modelo que
de fato respondeu (o custo é calculado com o preço dele).
"""

import threading
from collections.abc import Iterator
from dataclasses import dataclass, replace

from app.providers.base import ERROR_OVERLOADED, CompletionRequest, ProviderError, ProviderEvent, TextDelta
from app.providers.catalog import ModelInfo
from app.services.ai_settings import ResolvedProvider


@dataclass(frozen=True)
class ModelSwitch:
    previous: ModelInfo
    model: ModelInfo


def fallback_chain(resolved: ResolvedProvider) -> list[ModelInfo]:
    chain = [resolved.model]
    for model_id in resolved.provider_info.overload_fallback:
        model = resolved.provider_info.model(model_id)
        if model is not None and all(m.id != model.id for m in chain):
            chain.append(model)
    return chain


def stream_with_fallback(resolved: ResolvedProvider, request: CompletionRequest,
                         cancel: threading.Event) -> Iterator[ProviderEvent | ModelSwitch]:
    chain = fallback_chain(resolved)
    for index, model in enumerate(chain):
        attempt = request if index == 0 else replace(
            request, model=model.id, max_tokens=model.max_output_tokens, effort=model.effort,
            refusal_fallback=model.refusal_fallback)
        started = False
        try:
            for event in resolved.provider.stream(resolved.api_key, attempt, cancel):
                if isinstance(event, TextDelta):
                    started = True
                yield event
            return
        except ProviderError as exc:
            last = index == len(chain) - 1
            if exc.kind != ERROR_OVERLOADED or started or cancel.is_set():
                raise
            if last:
                if len(chain) == 1:
                    raise
                tried = ", ".join(m.label for m in chain)
                raise ProviderError(ERROR_OVERLOADED, (
                    f"Todos os modelos do {resolved.provider_info.display_name} estão sobrecarregados agora "
                    f"(tentei {tried}). É um pico de uso do lado do Google; tente de novo em um ou dois minutos."
                )) from None
            yield ModelSwitch(model, chain[index + 1])
