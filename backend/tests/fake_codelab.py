"""Respostas do Gemini FALSO para o Laboratório de Código ([[TAREFA:LAB_...]] no pedido).

Gatilhos: no material ou no código — JSONRUIM (não é JSON), OUTRALINGUA (linguagem diferente da pedida),
FALTAITEM (correção sem avaliar todos os requisitos); no código do aluno — BUGADO (erro grave), PARCIAL (incompleto).
"""

import json
import re

_LANG = re.compile(r"<linguagem>(.*?)</linguagem>")
_EX = re.compile(r"<exercicio>\s*(\{.*?\})\s*</exercicio>", re.S)
_CODE = re.compile(r"<codigo_do_aluno>\n(.*?)\n</codigo_do_aluno>", re.S)
_REF = re.compile(r'<trecho ref="([AB]) p\.(\d+)">')

STARTERS = {
    "python": "def contar_folhas(raiz):\n    # TODO: conte as folhas da árvore\n    pass\n",
    "c": "#include <stdio.h>\n\nint soma_vetor(int *v, int n) {\n    // TODO: some os elementos\n    return 0;\n}\n",
    "sql": "-- Tabelas: aluno(id, nome, curso_id), curso(id, nome)\n-- TODO: liste o nome de cada aluno com o nome do curso\n",
    "typescript": "async function buscarUsuario(id: number) {\n    // Implemente a busca do usuário aqui\n}\n",
    "javascript": "function somaPares(lista) {\n  // TODO\n}\n",
    "java": "public class Pilha {\n    // TODO: implemente push, pop e isEmpty\n}\n",
}
SOLUTIONS = {
    "python": "def contar_folhas(raiz):\n    # árvore vazia não tem folhas\n    if raiz is None:\n        return 0\n"
              "    if raiz.esq is None and raiz.dir is None:\n        return 1\n"
              "    return contar_folhas(raiz.esq) + contar_folhas(raiz.dir)\n",
    "c": "#include <stdio.h>\n\nint soma_vetor(int *v, int n) {\n    int total = 0;\n    for (int i = 0; i < n; i++) {\n"
         "        total += v[i];\n    }\n    return total;\n}\n",
    "sql": "SELECT a.nome, c.nome AS curso\nFROM aluno a\nJOIN curso c ON c.id = a.curso_id;\n",
}
LABELS = {"python": "Python", "c": "C", "sql": "SQL", "typescript": "TypeScript", "javascript": "JavaScript",
          "java": "Java"}


def _lang_id(label: str) -> str:
    low = label.strip().lower()
    for lid, lab in LABELS.items():
        if low.startswith(lab.lower()):
            return lid
    return "python"


def build_lab_answer(text: str) -> str | None:
    if "[[TAREFA:LAB_" not in text:
        return None
    if "JSONRUIM" in text:
        return "Aqui está o exercício! (sem JSON)"
    refs = [f"{s} p.{p}" for s, p in dict.fromkeys(_REF.findall(text))][:2] or ["A p.1"]
    if "[[TAREFA:LAB_GERAR]]" in text:
        m = _LANG.search(text)
        lang = _lang_id(m.group(1)) if m else "python"
        if "OUTRALINGUA" in text:
            lang = "java" if lang != "java" else "python"
        titles = {"python": "Contar as folhas de uma árvore binária", "c": "Somar os elementos de um vetor",
                  "sql": "Listar alunos com seus cursos (JOIN)"}
        return json.dumps({
            "title": titles.get(lang, f"Desafio em {LABELS.get(lang, lang)}"),
            "description": "Implemente a função descrita, seguindo o que foi visto no material. Considere casos especiais.",
            "objective": "Praticar recursão e casos-base.", "language": LABELS.get(lang, lang),
            "technologies": [], "difficulty": "intermediario", "kind": "estrutura de dados",
            "requirements": ["Tratar a entrada vazia", "Retornar o resultado correto", "Usar a abordagem vista no material"],
            "constraints": ["Não usar bibliotecas externas"],
            "examples": [{"input": "árvore com 3 folhas", "output": "3", "explanation": ""}],
            "usage_example": "print(contar_folhas(raiz))",
            "criteria": [{"text": "Correção lógica", "weight": 3}, {"text": "Casos especiais", "weight": 2},
                         {"text": "Legibilidade", "weight": 1}],
            "starter_code": STARTERS.get(lang, "// TODO\n"),
            "hints": ["Pense no conceito de caso-base.", "Divida o problema nos dois lados da estrutura.",
                      "Some os resultados das chamadas para cada lado."],
            "references": refs}, ensure_ascii=False)
    exercise = json.loads(_EX.search(text).group(1)) if _EX.search(text) else {}
    if "[[TAREFA:LAB_SOLUCAO]]" in text:
        lang = exercise.get("language", "python")
        return json.dumps({"code": SOLUTIONS.get(lang, f"// solução de referência em {lang}\n"),
                           "explanation": "Trata o caso vazio primeiro e depois combina os resultados.",
                           "decisions": ["Caso-base explícito", "Recursão nos dois lados"]}, ensure_ascii=False)
    # correção
    code_block = _CODE.search(text).group(1) if _CODE.search(text) else ""
    lines = code_block.split("\n")
    n_req, n_crit = len(exercise.get("requirements", [])), len(exercise.get("criteria", []))
    bad = "BUGADO" in code_block
    partial = "PARCIAL" in code_block
    status = "unmet" if bad else "partial" if partial else "met"
    reqs = [{"index": i, "status": status if i == 1 else "met", "comment": "ok" if status == "met" else "incompleto"}
            for i in range(1, n_req + 1)]
    if "FALTAITEM" in code_block:
        reqs = reqs[:-1]
    crits = [{"index": i, "status": status if i <= 2 else "met", "comment": "avaliado"} for i in range(1, n_crit + 1)]
    last = max((i for i, l in enumerate(lines, start=1) if l.split("| ", 1)[-1].strip()), default=1)
    annotations = [
        {"line": 1, "severity": "correct", "title": "Assinatura correta", "explanation": "A função tem a assinatura pedida."},
        {"line": last, "end_line": last, "severity": "error" if bad else "warning" if partial else "suggestion",
         "title": "Caso vazio" if not bad else "Retorno incorreto",
         "explanation": "O exercício exige tratar a entrada vazia." if not bad else "O valor retornado não resolve o problema.",
         "suggestion": "Verifique a entrada antes de processar."},
        {"line": 999, "severity": "warning", "title": "Fora do código", "explanation": "Linha inexistente (deve ser descartada)."},
    ]
    return json.dumps({
        "summary": "Correção de teste.", "requirements": reqs, "criteria": crits,
        "positives": ["Boa organização"], "errors": ["Retorno incorreto"] if bad else [],
        "suggestions": ["Trate a entrada vazia"], "explanations": ["Caso-base evita recursão infinita."],
        "annotations": annotations, "references": refs}, ensure_ascii=False)
