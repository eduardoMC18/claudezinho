"""Detecção de conteúdo de programação nos PDFs carregados (Laboratório de Código).

Usa o TEXTO indexado dos documentos (trechos do FTS5 espalhados pelo PDF inteiro), não o nome do arquivo. É
determinística, instantânea e sem custo: procura sinais de código (sintaxe de linguagens, SQL, rotas HTTP) e
conceitos de programação. "Tecnologia" em geral (redes, hardware, sistemas de informação) não basta: sem sinais
de código ou com poucos conceitos de implementação, o laboratório fica indisponível.
"""

import re
from dataclasses import dataclass, field

# ---- linguagens: (id, rótulo, padrões com peso) ----
_LANGS: list[tuple[str, str, list[tuple[str, float]]]] = [
    ("python", "Python", [
        (r"\bdef \w+\s*\([^)]*\)\s*:", 3), (r"\bimport \w+|\bfrom \w+(\.\w+)* import\b", 1.5), (r"\bprint\(", 1.5),
        (r"\belif\b", 2), (r"\bself\.\w+", 2), (r"__init__|__name__", 2.5), (r"\bNone\b|\bTrue\b|\bFalse\b", 0.5),
        (r"\bfor \w+ in (range|\w+)", 2), (r"\blen\(\w+", 1), (r"\bPython\b", 2)]),
    ("c", "C", [
        (r"#include\s*<\w+\.h>", 3), (r"\bprintf\s*\(", 2), (r"\bscanf\s*\(", 2.5), (r"\bmalloc\s*\(|\bfree\s*\(", 2.5),
        (r"\bint main\s*\(", 2.5), (r"\bsizeof\s*\(", 1.5), (r"\bstruct \w+\s*\{", 2), (r"\w+->\w+", 1),
        (r"\blinguagem C\b", 2)]),
    ("cpp", "C++", [
        (r"#include\s*<(iostream|vector|string|map)>", 3), (r"\bstd::\w+", 2.5), (r"\bcout\s*<<|\bcin\s*>>", 2.5),
        (r"\btemplate\s*<", 2), (r"\bC\+\+", 2)]),
    ("java", "Java", [
        (r"public static void main", 3), (r"System\.out\.print", 3), (r"\bpublic class \w+", 2),
        (r"\bprivate (int|String|double|boolean|List)\b", 1.5), (r"\bnew (ArrayList|HashMap|Scanner)\b", 2),
        (r"\bJava\b", 1.5)]),
    ("csharp", "C#", [
        (r"\busing System", 3), (r"Console\.Write(Line)?\(", 3), (r"\bnamespace \w+", 1.5), (r"\bC#", 2)]),
    ("javascript", "JavaScript", [
        (r"\bfunction \w+\s*\(", 1.5), (r"\b(const|let) \w+\s*=", 1.5), (r"=>", 1), (r"console\.log\(", 2.5),
        (r"\brequire\(['\"]", 2), (r"\bdocument\.(getElementById|querySelector)", 2.5), (r"\bJavaScript\b", 2),
        (r"\bNode\.?js\b", 1.5)]),
    ("typescript", "TypeScript", [
        (r":\s*(string|number|boolean)\b", 2), (r"\binterface \w+\s*\{", 2.5), (r"\btype \w+\s*=", 2),
        (r"\bTypeScript\b", 3), (r"\w+<\w+>\s*\(", 0.5)]),
    ("sql", "SQL", [
        (r"\bSELECT\b[\s\S]{1,120}?\bFROM\b", 3), (r"\bINSERT INTO\b", 3), (r"\bCREATE TABLE\b", 3),
        (r"\b(INNER|LEFT|RIGHT) JOIN\b|\bJOIN\b \w+ ON\b", 2.5), (r"\bGROUP BY\b|\bORDER BY\b", 1.5),
        (r"\bPRIMARY KEY\b|\bFOREIGN KEY\b", 2), (r"\bUPDATE \w+ SET\b|\bDELETE FROM\b", 2.5), (r"\bSQL\b", 1)]),
    ("php", "PHP", [(r"<\?php", 3), (r"\$\w+\s*=", 1), (r"\becho \$", 2), (r"\bPHP\b", 2)]),
    ("go", "Go", [(r"\bfunc \w+\s*\(", 2.5), (r"\bpackage main\b", 3), (r"fmt\.Print", 3), (r"\bGolang\b", 2)]),
    ("rust", "Rust", [(r"\bfn \w+\s*\(", 2), (r"\blet mut\b", 3), (r"println!\(", 3), (r"\bRust\b", 1.5)]),
    ("kotlin", "Kotlin", [(r"\bfun \w+\s*\(", 2), (r"\bval \w+\s*=", 1.5), (r"\bKotlin\b", 3)]),
    ("html", "HTML/CSS", [(r"<(div|html|body|head|form|input|ul|li)\b[^>]*>", 2), (r"</\w+>", 1),
                          (r"\b(color|margin|padding|display)\s*:\s*[\w#]", 1.5), (r"\bHTML\b|\bCSS\b", 1.5)]),
]

_FRAMEWORKS: list[tuple[str, str]] = [
    ("Express", r"\bexpress\(\)|\brequire\(['\"]express|\bapp\.(get|post|put|delete)\(\s*['\"]/|\bExpress\b"),
    ("FastAPI", r"\bFastAPI\b|@app\.(get|post|put|delete)\("),
    ("Flask", r"\bFlask\b|@app\.route\("),
    ("Django", r"\bDjango\b|models\.Model\b"),
    ("React", r"\bReact\b|\buseState\b|\buseEffect\b"),
    ("Node.js", r"\bNode\.?js\b|\bnpm (install|run)\b"),
    ("Spring", r"\bSpring( Boot)?\b|@RestController|@GetMapping"),
    ("JDBC", r"\bJDBC\b|DriverManager\.getConnection"),
    ("NumPy/Pandas", r"\bnumpy\b|\bpandas\b|\bnp\.array\b|\bpd\.DataFrame\b"),
    ("JUnit", r"\bJUnit\b|@Test\b"),
]

# conceitos de implementação (texto em português, sem acento já tratado pelo padrão)
_CONCEPTS: list[tuple[str, str]] = [
    ("algoritmos", r"\balgoritmos?\b"), ("lógica de programação", r"\bl[óo]gica de programa[çc][ãa]o\b"),
    ("estruturas de dados", r"\bestruturas? de dados\b"), ("pilha", r"\bpilhas?\b|\bstack\b"),
    ("fila", r"\bfilas?\b|\bqueue\b"), ("lista encadeada", r"\blistas? (simplesmente |duplamente )?encadeadas?\b|\blinked list\b"),
    ("árvore", r"\b[áa]rvores? (bin[áa]ria|de busca|AVL)\b|\bbinary tree\b"), ("grafo", r"\bgrafos?\b"),
    ("recursão", r"\brecurs(ão|ao|iva|ivo|ividade)\b"), ("ponteiros", r"\bponteiros?\b|\bpointers?\b"),
    ("vetores e matrizes", r"\bvetor(es)?\b|\bmatriz(es)?\b|\barrays?\b"),
    ("ordenação", r"\bordena[çc][ãa]o\b|\bbubble ?sort\b|\bquick ?sort\b|\bmerge ?sort\b"),
    ("busca", r"\bbusca (bin[áa]ria|sequencial|linear)\b|\bbinary search\b"),
    ("complexidade", r"\bcomplexidade (de tempo|assint[óo]tica)?\b|\bO\(n( log n|\^2|²)?\)"),
    ("orientação a objetos", r"\borienta[çc][ãa]o a objetos\b|\bPOO\b"), ("classes e objetos", r"\bclasses?\b.{0,40}\bobjetos?\b"),
    ("herança", r"\bheran[çc]a\b"), ("polimorfismo", r"\bpolimorfismo\b"), ("encapsulamento", r"\bencapsulamento\b"),
    ("funções", r"\bfun[çc][õo]es\b|\bfun[çc][ãa]o (recursiva|que recebe|retorna)\b"),
    ("laços de repetição", r"\bla[çc]os? de repeti[çc][ãa]o\b|\bestrutura de repeti[çc][ãa]o\b|\bwhile\b"),
    ("condicionais", r"\bestruturas? condiciona(l|is)\b|\bif\b.{0,30}\belse\b"),
    ("variáveis e tipos", r"\bvari[áa]veis\b|\btipos? de dados\b"),
    ("APIs REST", r"\bREST(ful)?\b|\bAPI\b|\bendpoints?\b"), ("rotas e middlewares", r"\brotas?\b|\bmiddlewares?\b"),
    ("HTTP", r"\bHTTP\b|\b(GET|POST|PUT|DELETE) /\w"), ("JSON", r"\bJSON\b"),
    ("banco de dados", r"\bbancos? de dados\b|\bSGBD\b"), ("consultas SQL", r"\bconsultas?\b.{0,30}\bSQL\b|\bjoins?\b"),
    ("modelagem relacional", r"\bchave (prim[áa]ria|estrangeira)\b|\bnormaliza[çc][ãa]o\b"),
    ("testes", r"\btestes? (unit[áa]rios?|automatizados?)\b"), ("compilação", r"\bcompila(dor|r|ção)\b"),
    ("exceções", r"\bexce[çc](ão|ões)\b|\btry\b.{0,40}\b(catch|except)\b"),
]
_ADVANCED = {"grafo", "complexidade", "ponteiros", "árvore", "polimorfismo", "testes", "modelagem relacional"}
_EXERCISE_HINT = re.compile(r"\bexerc[íi]cios?\b|\batividades? pr[áa]ticas?\b|\bimplemente\b|\bescreva um programa\b|"
                            r"\bfa[çc]a um programa\b|\bdesenvolva (uma|um)\b", re.IGNORECASE)

_COMPILED_LANGS = [(lid, label, [(re.compile(p, re.MULTILINE), w) for p, w in pats]) for lid, label, pats in _LANGS]
_COMPILED_FW = [(name, re.compile(p)) for name, p in _FRAMEWORKS]
_COMPILED_CONCEPTS = [(name, re.compile(p, re.IGNORECASE)) for name, p in _CONCEPTS]
_CODE_TOKEN = re.compile(r"[{};]\s|==|!=|<=|>=|\+\+|\(\)|\w+\(\w*\)|\[\d*\]")

# Limiares (calibrados nos testes): sinais de código de verdade, não só vocabulário.
MIN_CODE_SCORE = 8.0
MIN_CONCEPTS_WITH_SOME_CODE = 5
MIN_CODE_SCORE_WITH_CONCEPTS = 3.0


@dataclass
class ProgrammingProfile:
    is_programming: bool
    reason: str
    code_score: float = 0.0
    languages: list[dict] = field(default_factory=list)     # [{id, label, score}] da mais forte para a mais fraca
    frameworks: list[str] = field(default_factory=list)
    concepts: list[str] = field(default_factory=list)
    code_pages: list[str] = field(default_factory=list)      # rótulos "A p.3" com exemplos de código
    exercise_pages: list[str] = field(default_factory=list)  # páginas que mencionam exercícios/atividades
    difficulty: str = "iniciante"
    documents: list[dict] = field(default_factory=list)      # [{slot, name, is_programming}]

    def to_dict(self) -> dict:
        return {
            "is_programming": self.is_programming, "reason": self.reason, "code_score": round(self.code_score, 1),
            "languages": self.languages, "frameworks": self.frameworks, "concepts": self.concepts,
            "code_pages": self.code_pages[:12], "exercise_pages": self.exercise_pages[:12],
            "difficulty": self.difficulty, "documents": self.documents,
        }


def chunk_code_score(text: str) -> float:
    """Quanto um trecho "parece código" (usado também para escolher os trechos enviados à IA)."""
    score = 0.0
    for _, _, patterns in _COMPILED_LANGS:
        for rx, weight in patterns:
            hits = len(rx.findall(text))
            if hits:
                score += weight * min(hits, 3)
    tokens = len(_CODE_TOKEN.findall(text))
    return score + min(tokens, 30) * 0.15


def analyze(samples: list[tuple[str, str, int, str]]) -> ProgrammingProfile:
    """`samples`: (slot, nome do documento, página, texto) — trechos espalhados pelos documentos prontos."""
    if not samples:
        return ProgrammingProfile(False, "Nenhum PDF com texto pesquisável está carregado no Leitor de PDFs.")
    lang_scores: dict[str, float] = {}
    frameworks: dict[str, int] = {}
    concepts: dict[str, int] = {}
    code_pages: list[str] = []
    exercise_pages: list[str] = []
    per_doc: dict[str, dict] = {}
    total = 0.0
    for slot, name, page, text in samples:
        doc = per_doc.setdefault(slot, {"slot": slot, "name": name, "score": 0.0, "concepts": set()})
        piece = 0.0
        for lid, _, patterns in _COMPILED_LANGS:
            s = sum(w * min(len(rx.findall(text)), 3) for rx, w in patterns)
            if s:
                lang_scores[lid] = lang_scores.get(lid, 0.0) + s
                piece += s
        piece += min(len(_CODE_TOKEN.findall(text)), 30) * 0.15
        total += piece
        doc["score"] += piece
        label = f"{slot} p.{page}"
        if piece >= 4 and label not in code_pages:
            code_pages.append(label)
        for fname, rx in _COMPILED_FW:
            if rx.search(text):
                frameworks[fname] = frameworks.get(fname, 0) + 1
        for cname, rx in _COMPILED_CONCEPTS:
            if rx.search(text):
                concepts[cname] = concepts.get(cname, 0) + 1
                doc["concepts"].add(cname)
        if _EXERCISE_HINT.search(text) and label not in exercise_pages:
            exercise_pages.append(label)

    concept_list = [c for c, _ in sorted(concepts.items(), key=lambda kv: -kv[1])]
    is_prog = total >= MIN_CODE_SCORE or (len(concept_list) >= MIN_CONCEPTS_WITH_SOME_CODE
                                          and total >= MIN_CODE_SCORE_WITH_CONCEPTS)
    # linguagens: só as com sinal relevante (evita "Go" por causa de um "func(" solto)
    top = max(lang_scores.values(), default=0.0)
    labels = {lid: label for lid, label, _ in _COMPILED_LANGS}
    languages = [{"id": lid, "label": labels[lid], "score": round(s, 1)}
                 for lid, s in sorted(lang_scores.items(), key=lambda kv: -kv[1])
                 if s >= 6 and s >= top * 0.2]
    # TypeScript reaproveita sinais de JavaScript; se ambos aparecem, o TS forte vem primeiro
    advanced = len(_ADVANCED & set(concept_list))
    difficulty = "avançado" if advanced >= 3 else "intermediário" if advanced >= 1 or len(concept_list) >= 8 else "iniciante"
    documents = [{"slot": d["slot"], "name": d["name"],
                  "is_programming": d["score"] >= MIN_CODE_SCORE or (len(d["concepts"]) >= MIN_CONCEPTS_WITH_SOME_CODE
                                                                    and d["score"] >= MIN_CODE_SCORE_WITH_CONCEPTS)}
                 for d in sorted(per_doc.values(), key=lambda d: d["slot"])]
    if is_prog:
        reason = "Conteúdo de programação identificado nos PDFs."
    elif concept_list:
        reason = ("Os PDFs falam de tecnologia, mas quase não têm código nem atividades de implementação. "
                  "Carregue PDFs de uma matéria de programação (algoritmos, estruturas de dados, linguagens, "
                  "desenvolvimento web, banco de dados/SQL...).")
    else:
        reason = ("Não foi identificado conteúdo de programação nos PDFs carregados. Carregue PDFs de uma matéria "
                  "relacionada à programação para usar o Laboratório de Código.")
    return ProgrammingProfile(is_prog, reason, total, languages if is_prog else [],
                              [f for f, _ in sorted(frameworks.items(), key=lambda kv: -kv[1])] if is_prog else [],
                              concept_list[:14], code_pages, exercise_pages, difficulty, documents)


def language_label(lang_id: str) -> str:
    for lid, label, _ in _COMPILED_LANGS:
        if lid == lang_id:
            return label
    return lang_id


# nomes que a IA pode usar para a mesma linguagem
_ALIASES = {
    "py": "python", "python3": "python", "c": "c", "c++": "cpp", "cpp": "cpp", "java": "java", "c#": "csharp",
    "csharp": "csharp", "cs": "csharp", "js": "javascript", "javascript": "javascript", "node": "javascript",
    "node.js": "javascript", "nodejs": "javascript", "ts": "typescript", "typescript": "typescript", "sql": "sql",
    "mysql": "sql", "postgresql": "sql", "sqlite": "sql", "php": "php", "go": "go", "golang": "go", "rust": "rust",
    "kotlin": "kotlin", "html": "html", "css": "html", "html/css": "html",
}


def normalize_language(name: str) -> str | None:
    key = (name or "").strip().lower()
    if key in _ALIASES:
        return _ALIASES[key]
    for lid, label, _ in _COMPILED_LANGS:
        if key == label.lower():
            return lid
    return None


SUPPORTED_LANGUAGES = [lid for lid, _, _ in _COMPILED_LANGS]
