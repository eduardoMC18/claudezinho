"""Laboratório de Código, contra o Gemini FALSO (tests/fake_codelab.py). Nenhuma chamada real."""

import pytest
from fastapi.testclient import TestClient

from app.services.code_detection import analyze, normalize_language
from tests.conftest import HEADERS, build_app
from tests.test_gemini import TOPICS_A, TOPICS_B, save_key

PYTHON_PAGES = [
    "Aula 5 - Arvores binarias em Python. Uma arvore binaria tem raiz, subarvore esquerda e direita. "
    "class No: def __init__(self, valor): self.valor = valor; self.esq = None; self.dir = None",
    "Percurso recursivo: def em_ordem(no): if no is None: return; em_ordem(no.esq); print(no.valor); "
    "em_ordem(no.dir). A recursao precisa de um caso base.",
    "Exercicios: implemente uma funcao que conte os nos da arvore. for x in range(10): print(x). "
    "Estruturas de dados como pilha e fila tambem usam listas: pilha.append(x); pilha.pop()",
]
C_PAGES = [
    "Ponteiros em C. #include <stdio.h> int main() { int x = 10; int *p = &x; printf(\"%d\", *p); return 0; }",
    "Alocacao dinamica: int *v = malloc(n * sizeof(int)); free(v); struct No { int valor; struct No *prox; };",
    "Lista encadeada: cada no aponta para o proximo com p->prox. Exercicio: escreva um programa que some um vetor.",
]
SQL_PAGES = [
    "Banco de dados relacional. CREATE TABLE aluno (id INT PRIMARY KEY, nome VARCHAR(80), curso_id INT);",
    "Consultas: SELECT nome FROM aluno WHERE curso_id = 2 ORDER BY nome; INSERT INTO aluno VALUES (1, 'Ana', 2);",
    "Juncoes: SELECT a.nome, c.nome FROM aluno a INNER JOIN curso c ON c.id = a.curso_id; chave estrangeira.",
]
NETWORK_PAGES = [  # tecnologia, mas não programação
    "Redes de computadores: o modelo OSI tem sete camadas. Roteadores encaminham pacotes entre redes.",
    "O protocolo TCP garante entrega confiavel; o UDP nao. Enderecos IPv4 tem 32 bits e mascaras de sub-rede.",
    "Hardware: processador, memoria RAM, barramentos e dispositivos de entrada e saida. Fibra optica e cabos.",
]


@pytest.fixture()
def lab(client: TestClient) -> TestClient:
    save_key(client)
    return client


def load(client: TestClient, make_topic_pdf, a: list[str] | None, b: list[str] | None = None) -> None:
    for slot, pages in (("A", a), ("B", b)):
        if pages is None:
            client.delete(f"/workspace/slots/{slot}", headers=HEADERS)
        else:
            client.put(f"/workspace/slots/{slot}", json={"path": str(make_topic_pdf(f"{slot}.pdf", pages))},
                       headers=HEADERS)


def status(client: TestClient) -> dict:
    return client.get("/codelab/status", headers=HEADERS).json()


def generate(client: TestClient, language: str | None = None):
    return client.post("/codelab/exercises", json={"language": language}, headers=HEADERS)


# ---------------------------------------------------------------- detecção

def test_detection_uses_content_and_identifies_languages() -> None:
    py = analyze([("A", "aula.pdf", i + 1, t) for i, t in enumerate(PYTHON_PAGES)])
    assert py.is_programming and py.languages[0]["id"] == "python"
    assert {"recursão", "estruturas de dados"} <= set(py.concepts)
    c = analyze([("A", "x.pdf", i + 1, t) for i, t in enumerate(C_PAGES)])
    assert c.is_programming and c.languages[0]["id"] == "c" and "ponteiros" in c.concepts
    sql = analyze([("B", "bd.pdf", i + 1, t) for i, t in enumerate(SQL_PAGES)])
    assert sql.is_programming and sql.languages[0]["id"] == "sql"
    assert sql.code_pages and sql.code_pages[0].startswith("B p.")


@pytest.mark.parametrize("pages", [TOPICS_A, TOPICS_B, NETWORK_PAGES])
def test_non_programming_content_is_not_programming(pages) -> None:
    profile = analyze([("A", "programacao_em_python.pdf", i + 1, t) for i, t in enumerate(pages)])
    assert not profile.is_programming and profile.languages == []  # o nome do arquivo não conta


def test_language_aliases() -> None:
    assert normalize_language("TypeScript") == "typescript" and normalize_language("C++") == "cpp"
    assert normalize_language("Node.js") == "javascript" and normalize_language("cobol") is None


def test_status_follows_loaded_documents(lab, make_topic_pdf) -> None:
    assert status(lab)["state"] == "no_documents" and not status(lab)["available"]
    load(lab, make_topic_pdf, TOPICS_A, TOPICS_B)
    st = status(lab)
    assert st["available"] is False and st["state"] == "not_programming" and "programação" in st["message"]
    load(lab, make_topic_pdf, PYTHON_PAGES, SQL_PAGES)  # trocar os PDFs reavalia
    st = status(lab)
    assert st["available"] and {l["id"] for l in st["profile"]["languages"]} >= {"python", "sql"}
    load(lab, make_topic_pdf, NETWORK_PAGES, None)
    assert status(lab)["state"] == "not_programming"


def test_generation_is_blocked_without_programming_content(lab, make_topic_pdf, fake_gemini) -> None:
    load(lab, make_topic_pdf, NETWORK_PAGES)
    fake_gemini.requests.clear()
    r = generate(lab)
    assert r.status_code == 409 and r.json()["detail"]["kind"] == "not_programming"
    assert fake_gemini.requests == []  # nem chamou a IA


# ---------------------------------------------------------------- geração

def test_generate_contextual_exercise(lab, make_topic_pdf, fake_gemini) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES)
    r = generate(lab)
    assert r.status_code == 200, r.text
    ex = r.json()
    assert ex["language"] == "python" and ex["language_label"] == "Python"
    assert ex["difficulty"] == "intermediário" and len(ex["requirements"]) == 3 and len(ex["criteria"]) == 3
    assert ex["starter_code"].startswith("def contar_folhas") and ex["code"] == ex["starter_code"]
    assert ex["references"] and all(r["slot"] == "A" for r in ex["references"])
    assert ex["hints"] == [] and ex["hints_total"] == 3 and ex["solution"] is None  # nada revelado ainda
    sent = fake_gemini.requests[-1]["body"]["contents"][-1]["parts"][0]["text"]
    assert "[[TAREFA:LAB_GERAR]]" in sent and "<linguagem>Python</linguagem>" in sent
    assert "def em_ordem" in sent  # trechos com código entram no contexto


@pytest.mark.parametrize("pages,lang", [(C_PAGES, "c"), (SQL_PAGES, "sql")])
def test_language_follows_material(lab, make_topic_pdf, pages, lang) -> None:
    load(lab, make_topic_pdf, pages)
    assert generate(lab).json()["language"] == lang


def test_user_can_choose_only_detected_languages(lab, make_topic_pdf) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES, SQL_PAGES)
    assert generate(lab, "SQL").json()["language"] == "sql"
    r = generate(lab, "java")
    assert r.status_code == 400 and r.json()["detail"]["kind"] == "bad_language"


def test_wrong_language_or_bad_json_from_ai_is_rejected(lab, make_topic_pdf) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES + ["OUTRALINGUA"])
    r = generate(lab)
    assert r.status_code == 502 and r.json()["detail"]["kind"] == "invalid_response"
    load(lab, make_topic_pdf, PYTHON_PAGES + ["JSONRUIM"])
    assert generate(lab).status_code == 502
    assert lab.get("/codelab/exercises", headers=HEADERS).json() == []  # nada foi salvo


def test_variety_avoids_recent_titles(lab, make_topic_pdf, fake_gemini) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES)
    generate(lab)
    generate(lab)
    sent = fake_gemini.requests[-1]["body"]["contents"][-1]["parts"][0]["text"]
    evitar = sent.split("<evitar>")[1].split("</evitar>")[0]
    assert "Contar as folhas de uma árvore binária" in evitar


# ---------------------------------------------------------------- correção

def grade(client, exercise_id: str, code: str):
    return client.post(f"/codelab/exercises/{exercise_id}/grade", json={"code": code}, headers=HEADERS)


def test_grade_scores_by_criteria_and_maps_annotations_to_lines(lab, make_topic_pdf, fake_gemini) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES)
    ex = generate(lab).json()
    code = "def contar_folhas(raiz):\n    if raiz is None:\n        return 0\n    return 1  # PARCIAL\n"
    r = grade(lab, ex["id"], code)
    assert r.status_code == 200, r.text
    g = r.json()
    # critérios (pesos 3,2,1): dois parciais + um atendido = (1,5+1+1)/6*10 = 5,8
    assert g["score"] == pytest.approx(5.8) and g["requirements_pct"] == 83
    assert [c["status"] for c in g["criteria"]] == ["partial", "partial", "met"]
    assert g["requirements"][0]["text"] == "Tratar a entrada vazia"
    lines = code.count("\n") + 1
    assert all(1 <= a["line"] <= a["end_line"] <= lines for a in g["annotations"])
    assert g["dropped_annotations"] == 1  # a observação na linha 999 foi descartada
    assert {a["severity"] for a in g["annotations"]} == {"correct", "warning"}
    assert g["code"] == code  # o código volta exatamente como foi enviado
    sent = fake_gemini.requests[-1]["body"]["contents"][-1]["parts"][0]["text"]
    assert "1| def contar_folhas(raiz):" in sent and "4|     return 1  # PARCIAL" in sent  # linhas numeradas


def test_grade_error_severity_and_original_code_is_preserved(lab, make_topic_pdf) -> None:
    load(lab, make_topic_pdf, C_PAGES)
    ex = generate(lab).json()
    code = "int soma_vetor(int *v, int n) {\n  return -1; // BUGADO\n}"
    g = grade(lab, ex["id"], code).json()
    assert g["score"] < 5 and any(a["severity"] == "error" for a in g["annotations"])
    saved = lab.get(f"/codelab/exercises/{ex['id']}", headers=HEADERS).json()
    assert saved["code"] == code and saved["last_grade"]["code"] == code
    assert saved["last_grade"]["score"] == g["score"] and len(saved["submissions"]) == 1


def test_grade_requires_code_and_rejects_incomplete_ai_answer(lab, make_topic_pdf) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES)
    ex = generate(lab).json()
    r = grade(lab, ex["id"], "   \n ")
    assert r.status_code == 400 and r.json()["detail"]["kind"] == "empty_code"
    r = grade(lab, ex["id"], "def f():\n    pass  # FALTAITEM\n")  # a IA não avaliou todos os requisitos
    assert r.status_code == 502 and r.json()["detail"]["kind"] == "invalid_response"
    saved = lab.get(f"/codelab/exercises/{ex['id']}", headers=HEADERS).json()
    assert saved["submissions"] == []


def test_regrade_after_changes(lab, make_topic_pdf) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES)
    ex = generate(lab).json()
    first = grade(lab, ex["id"], "def f():\n    return 0  # BUGADO\n").json()
    second = grade(lab, ex["id"], "def f(raiz):\n    if raiz is None:\n        return 0\n    return 1\n").json()
    assert first["score"] == pytest.approx(1.7) and second["score"] > first["score"]
    saved = lab.get(f"/codelab/exercises/{ex['id']}", headers=HEADERS).json()
    assert len(saved["submissions"]) == 2 and saved["best_score"] == second["score"] == 10.0


# ---------------------------------------------------------------- dicas e solução

def test_hints_are_progressive_and_never_more_than_three(lab, make_topic_pdf) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES)
    ex = generate(lab).json()
    seen = [lab.post(f"/codelab/exercises/{ex['id']}/hint", headers=HEADERS).json()["hints"] for _ in range(4)]
    assert [len(h) for h in seen] == [1, 2, 3, 3]
    assert seen[0][0].startswith("Pense no conceito")


def test_solution_only_on_request_and_kept(lab, make_topic_pdf, fake_gemini) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES)
    ex = generate(lab).json()
    code = "def contar_folhas(raiz):\n    pass\n"
    lab.put(f"/codelab/exercises/{ex['id']}/code", json={"code": code}, headers=HEADERS)
    sol = lab.post(f"/codelab/exercises/{ex['id']}/solution", headers=HEADERS).json()
    assert "return contar_folhas(raiz.esq) + contar_folhas(raiz.dir)" in sol["code"] and sol["decisions"]
    n = len(fake_gemini.requests)
    again = lab.post(f"/codelab/exercises/{ex['id']}/solution", headers=HEADERS).json()
    assert again["code"] == sol["code"] and len(fake_gemini.requests) == n  # não gera de novo
    saved = lab.get(f"/codelab/exercises/{ex['id']}", headers=HEADERS).json()
    assert saved["code"] == code and saved["solution"]["code"] == sol["code"]  # o código do aluno não foi trocado


# ---------------------------------------------------------------- histórico e retomada

def test_history_persists_and_exercise_can_be_resumed_after_restart(lab, make_topic_pdf, db_path, secrets,
                                                                    fake_anthropic, fake_gemini) -> None:
    load(lab, make_topic_pdf, PYTHON_PAGES, SQL_PAGES)
    ex = generate(lab).json()
    lab.put(f"/codelab/exercises/{ex['id']}/code", json={"code": "def contar_folhas(raiz):\n    return 0\n"},
            headers=HEADERS)
    grade(lab, ex["id"], "def contar_folhas(raiz):\n    return 0\n")
    lab.post(f"/codelab/exercises/{ex['id']}/hint", headers=HEADERS)
    lab.close()

    again = TestClient(build_app(db_path, secrets, fake_anthropic, fake_gemini))  # "reabre o app"
    hist = again.get("/codelab/exercises", headers=HEADERS).json()
    assert hist[0]["id"] == ex["id"] and hist[0]["language"] == "python" and hist[0]["submissions"] == 1
    assert hist[0]["subject"] == "A.pdf e B.pdf" and hist[0]["last_score"] is not None
    saved = again.get(f"/codelab/exercises/{ex['id']}", headers=HEADERS).json()
    assert saved["code"] == "def contar_folhas(raiz):\n    return 0\n" and len(saved["hints"]) == 1
    # retomar e corrigir de novo funciona mesmo com outros PDFs abertos (usa os trechos guardados)
    load(again, make_topic_pdf, C_PAGES)
    assert grade(again, ex["id"], "def contar_folhas(raiz):\n    return 1\n").status_code == 200
    assert again.delete(f"/codelab/exercises/{ex['id']}", headers=HEADERS).status_code == 204
    assert again.get(f"/codelab/exercises/{ex['id']}", headers=HEADERS).status_code == 404


def test_traditional_exercises_are_unaffected(lab, make_topic_pdf) -> None:
    load(lab, make_topic_pdf, TOPICS_A, TOPICS_B)
    r = lab.post("/exercises/generate", json={"kind": "objective"}, headers=HEADERS)
    assert r.status_code == 200 and len(r.json()["options"]) == 4
    assert lab.get("/codelab/exercises", headers=HEADERS).json() == []
