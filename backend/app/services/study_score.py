"""Nota da sessão de estudo (0 a 10): tempo 30%, páginas 30%, exercícios 40%.

É um indicador de atividade, não uma medida de aprendizagem. Dimensões fora do plano da sessão não entram, e
o peso delas é redistribuído proporcionalmente entre as demais.
"""

WEIGHTS = {"time": 0.30, "pages": 0.30, "exercises": 0.40}
PERFORMANCE_SHARE = 0.7  # exercícios: 70% desempenho, 30% quantidade
SECONDS_PER_EXERCISE = 15 * 60
CHARS_PER_SECOND = 15  # leitura de estudo, com folga
MIN_PAGE_READ, MAX_PAGE_READ, DEFAULT_PAGE_READ = 30, 300, 90


def estimate_page_goal(planned_seconds: int, practice: bool, total_pages: int, avg_chars: float) -> tuple[int, str]:
    """Meta de páginas a partir da duração e da densidade de texto do material escolhido."""
    per_page = min(max(avg_chars / CHARS_PER_SECOND, MIN_PAGE_READ), MAX_PAGE_READ) if avg_chars > 0 else DEFAULT_PAGE_READ
    share = 0.6 if practice else 1.0
    goal = max(1, round(planned_seconds * share / per_page))
    if total_pages:
        goal = min(goal, total_pages)
    basis = (f"estimada: ~{round(per_page)} s por página "
             f"({'pela quantidade de texto do material' if avg_chars > 0 else 'valor padrão, sem texto para medir'})")
    return goal, basis


def estimate_exercise_goal(planned_seconds: int, reading: bool) -> tuple[int, str]:
    share = 0.4 if reading else 1.0
    return max(1, round(planned_seconds * share / SECONDS_PER_EXERCISE)), "estimada: 1 exercício a cada 15 min de prática"


def compute_score(*, planned_seconds: int, effective_seconds: float, plan_reading: bool, plan_practice: bool,
                  pages: int, page_goal: int | None, exercise_scores: list[float | None],
                  exercise_goal: int | None) -> dict:
    t = min(10.0, 10 * effective_seconds / planned_seconds) if planned_seconds else 0.0
    dims = {"time": {"label": "Tempo", "applicable": True, "score": t,
                     "explanation": f"{_mmss(effective_seconds)} de {_mmss(planned_seconds)} planejados"}}

    if plan_reading:
        goal = page_goal or 1
        dims["pages"] = {"label": "Páginas", "applicable": True, "score": min(10.0, 10 * pages / goal),
                         "explanation": f"{pages} {'página única' if pages == 1 else 'páginas únicas'} de uma meta de {goal}"}
    else:
        dims["pages"] = {"label": "Páginas", "applicable": False, "score": None,
                         "explanation": "leitura não fazia parte desta sessão"}

    if plan_practice:
        count = len(exercise_scores)
        goal = exercise_goal or 1
        graded = [s for s in exercise_scores if s is not None]
        if count == 0:
            score, why = 0.0, "nenhum exercício concluído (a prática fazia parte do plano): 0"
        else:
            quantity = min(1.0, count / goal) * 10
            performance = sum(graded) / len(graded) if graded else 0.0
            score = PERFORMANCE_SHARE * performance + (1 - PERFORMANCE_SHARE) * quantity
            why = f"{count} {'concluído' if count == 1 else 'concluídos'} (meta {goal}), desempenho médio {performance:.1f}".replace(".", ",")
        dims["exercises"] = {"label": "Exercícios", "applicable": True, "score": score, "explanation": why}
    else:
        dims["exercises"] = {"label": "Exercícios", "applicable": False, "score": None,
                             "explanation": "prática não fazia parte desta sessão"}

    total_weight = sum(WEIGHTS[k] for k, d in dims.items() if d["applicable"])
    final = 0.0
    for key, dim in dims.items():
        dim["base_weight"] = WEIGHTS[key]
        dim["weight"] = WEIGHTS[key] / total_weight if dim["applicable"] else 0.0
        if dim["applicable"]:
            final += dim["score"] * dim["weight"]
            dim["score"] = round(dim["score"], 1)
    final = round(final, 1)
    return {"final": final, "dimensions": dims, "comment": _comment(final, dims)}


def _comment(final: float, dims: dict) -> str:
    applicable = [d for d in dims.values() if d["applicable"]]
    head = ("Sessão muito produtiva." if final >= 8.5 else "Boa sessão." if final >= 6.5
            else "Sessão parcial." if final >= 4 else "Pouca atividade registrada.")
    if len(applicable) > 1:
        weakest = min(applicable, key=lambda d: d["score"])
        if weakest["score"] < 8:
            head += f" O ponto que mais pesou foi {weakest['label'].lower()}."
    return head + " A nota indica atividade registrada, não o quanto você aprendeu."


def _mmss(seconds: float) -> str:
    minutes, secs = divmod(int(round(seconds)), 60)
    return f"{minutes} min {secs:02d} s" if secs else f"{minutes} min"
