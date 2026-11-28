"""Troca automática de modelo quando o escolhido está sobrecarregado (503 "high demand")."""

import threading

import pytest

from app.providers.base import ERROR_OVERLOADED, ERROR_RATE_LIMIT, CompletionRequest, Finished, ProviderError, \
    ProviderMessage, TextDelta, Usage
from app.providers.catalog import load_catalog
from app.services.ai_settings import ResolvedProvider
from app.services.fallback import ModelSwitch, fallback_chain, stream_with_fallback
from tests.conftest import HEADERS
from tests.test_gemini import ask, events_of, load_docs, save_key


class ScriptedProvider:
    """Provedor de mentira: cada modelo tem um comportamento."""
    id = "gemini"

    def __init__(self, behaviour: dict[str, str]) -> None:
        self.behaviour = behaviour
        self.calls: list[str] = []

    def stream(self, api_key, request, cancel):
        self.calls.append(request.model)
        mode = self.behaviour.get(request.model, "ok")
        if mode == "overloaded":
            raise ProviderError(ERROR_OVERLOADED, "503")
        if mode == "quota":
            raise ProviderError(ERROR_RATE_LIMIT, "429")
        if mode == "partial":
            yield TextDelta("começo")
            raise ProviderError(ERROR_OVERLOADED, "503 no meio")
        yield TextDelta(f"resposta de {request.model}")
        yield Finished(usage=Usage(10, 5))


def resolved_with(provider) -> ResolvedProvider:
    info = load_catalog().provider("gemini")
    return ResolvedProvider(provider, info, info.model("gemini-3.5-flash-lite"), "chave")


def request() -> CompletionRequest:
    return CompletionRequest(model="gemini-3.5-flash-lite", system="s", messages=[ProviderMessage("user", "oi")], max_tokens=100)


def test_chain_starts_with_chosen_model_and_has_no_duplicates() -> None:
    chain = [m.id for m in fallback_chain(resolved_with(ScriptedProvider({})))]
    assert chain[0] == "gemini-3.5-flash-lite" and len(chain) == len(set(chain)) == 4


def test_overloaded_model_switches_to_next() -> None:
    p = ScriptedProvider({"gemini-3.5-flash-lite": "overloaded"})
    events = list(stream_with_fallback(resolved_with(p), request(), threading.Event()))
    switch = next(e for e in events if isinstance(e, ModelSwitch))
    assert switch.previous.id == "gemini-3.5-flash-lite" and switch.model.id == "gemini-3.6-flash"
    assert any(isinstance(e, TextDelta) and "gemini-3.6-flash" in e.text for e in events)
    assert p.calls == ["gemini-3.5-flash-lite", "gemini-3.6-flash"]


@pytest.mark.parametrize("mode", ["quota", "partial"])
def test_no_switch_for_other_errors_or_after_text_started(mode) -> None:
    p = ScriptedProvider({"gemini-3.5-flash-lite": mode})
    with pytest.raises(ProviderError):
        list(stream_with_fallback(resolved_with(p), request(), threading.Event()))
    assert p.calls == ["gemini-3.5-flash-lite"]  # não repete a resposta com outro modelo


def test_cancelled_request_does_not_switch() -> None:
    p = ScriptedProvider({"gemini-3.5-flash-lite": "overloaded"})
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(ProviderError):
        list(stream_with_fallback(resolved_with(p), request(), cancel))
    assert p.calls == ["gemini-3.5-flash-lite"]


def test_chat_answers_with_another_model_and_records_it(client, make_topic_pdf, fake_gemini) -> None:
    save_key(client)
    load_docs(client, make_topic_pdf)
    events = events_of(ask(client, "mitocôndria SOBRECARGA"))
    names = [n for n, _ in events]
    assert "model" in names and names[-1] == "done"
    switch = next(d for n, d in events if n == "model")
    assert switch["model"] == "gemini-3.6-flash" and switch["previous"] == "Gemini 3.5 Flash-Lite"
    message = events[-1][1]["message"]
    assert message["model"] == "gemini-3.6-flash" and message["status"] == "complete" and message["content"]
    assert message["usage"]["fallback_from"] == "gemini-3.5-flash-lite"
    # custo calculado com o preço do modelo que respondeu (3.6 Flash: US$ 0,75 / 3,75 por milhão)
    u = message["usage"]
    assert u["cost_usd"] == pytest.approx((u["input_tokens"] * 0.75 + u["output_tokens"] * 3.75) / 1e6)
    # a conversa salva também registra o modelo real
    conv = client.get("/conversations/current", headers=HEADERS).json()
    assert conv["messages"][-1]["model"] == "gemini-3.6-flash"


def test_exercises_also_switch_model(client, make_topic_pdf, fake_gemini) -> None:
    save_key(client)
    for slot, name in (("A", "a.pdf"), ("B", "b.pdf")):
        path = make_topic_pdf(name, ["SOBRECARGA mitocôndria produz ATP na respiração celular.", "O núcleo guarda o DNA."])
        client.put(f"/workspace/slots/{slot}", json={"path": str(path)}, headers=HEADERS)
    r = client.post("/exercises/generate", json={"kind": "objective"}, headers=HEADERS)
    assert r.status_code == 200, r.text
    models = [rq["path"].split("models/")[1].split(":")[0] for rq in fake_gemini.requests if "Content" in rq["path"]]
    assert models[0] == "gemini-3.5-flash-lite" and "gemini-3.6-flash" in models
