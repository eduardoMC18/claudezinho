-- Laboratório de Código: desafios de programação, código do aluno e correções (histórico persistente).

CREATE TABLE lab_exercise (
    id              TEXT PRIMARY KEY,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    title           TEXT NOT NULL,
    language        TEXT NOT NULL,
    difficulty      TEXT NOT NULL,
    kind            TEXT NOT NULL,
    subject         TEXT NOT NULL,          -- documentos de origem ("aula.pdf e lista.pdf")
    exercise_json   TEXT NOT NULL,          -- enunciado (o que a interface mostra)
    hints_json      TEXT NOT NULL,          -- dicas: só as já pedidas saem do backend
    hints_revealed  INTEGER NOT NULL DEFAULT 0,
    references_json TEXT NOT NULL,
    context_json    TEXT NOT NULL,          -- trechos enviados à IA (corrigir/solução mesmo se os PDFs mudarem)
    code            TEXT NOT NULL,          -- rascunho atual do aluno (nunca alterado pela correção)
    solution_json   TEXT,                   -- código esperado, só depois de pedido
    best_score      REAL,
    model           TEXT,
    usage_json      TEXT
);
CREATE INDEX idx_lab_exercise_updated ON lab_exercise (updated_at);

CREATE TABLE lab_submission (
    id          TEXT PRIMARY KEY,
    exercise_id TEXT NOT NULL REFERENCES lab_exercise(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    code        TEXT NOT NULL,              -- exatamente o código corrigido
    grade_json  TEXT NOT NULL,
    score       REAL NOT NULL
);
CREATE INDEX idx_lab_submission_exercise ON lab_submission (exercise_id, created_at);
