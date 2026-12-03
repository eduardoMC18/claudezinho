-- Painel de Estudos: sessões, trechos de tempo ativo, páginas vistas e atividades.
-- Tempos em segundos desde a época (UTC). O tempo efetivo é a soma dos trechos (study_segment):
-- pausas e períodos com o app fechado são os intervalos ENTRE trechos.

CREATE TABLE study_session (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL DEFAULT '',
    subject         TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL CHECK (status IN ('running', 'paused', 'completed', 'stopped')),
    planned_seconds INTEGER NOT NULL,
    created_at      REAL NOT NULL,
    ended_at        REAL,
    last_seen_at    REAL NOT NULL,          -- último sinal de vida da interface
    pause_reason    TEXT,                   -- user | recovery
    plan_reading    INTEGER NOT NULL,
    plan_practice   INTEGER NOT NULL,
    page_goal       INTEGER,                -- meta efetiva (informada ou estimada)
    page_goal_basis TEXT,
    exercise_goal   INTEGER,
    exercise_goal_basis TEXT,
    min_page_seconds INTEGER NOT NULL,
    documents_json  TEXT NOT NULL,          -- documentos escolhidos no início
    score           REAL,
    score_json      TEXT,
    result_seen     INTEGER NOT NULL DEFAULT 0
);
-- no máximo UMA sessão ativa (rodando ou pausada)
CREATE UNIQUE INDEX idx_study_one_active ON study_session ((1)) WHERE status IN ('running', 'paused');

CREATE TABLE study_segment (
    id         INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES study_session(id) ON DELETE CASCADE,
    started_at REAL NOT NULL,
    ended_at   REAL
);
CREATE INDEX idx_study_segment ON study_segment (session_id, started_at);

CREATE TABLE study_page (
    session_id    TEXT NOT NULL REFERENCES study_session(id) ON DELETE CASCADE,
    doc_key       TEXT NOT NULL,            -- sha256 do arquivo: o mesmo PDF nos dois painéis conta uma vez
    page          INTEGER NOT NULL,
    document_id   TEXT NOT NULL,
    document_name TEXT NOT NULL,
    seconds       REAL NOT NULL DEFAULT 0,
    first_seen_at REAL NOT NULL,
    counted_at    REAL,                     -- quando atingiu o tempo mínimo
    PRIMARY KEY (session_id, doc_key, page)
);

-- lotes de visualização já aplicados (reenvio não conta duas vezes)
CREATE TABLE study_batch (
    session_id TEXT NOT NULL REFERENCES study_session(id) ON DELETE CASCADE,
    batch_id   TEXT NOT NULL,
    PRIMARY KEY (session_id, batch_id)
);

CREATE TABLE study_activity (
    id         INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES study_session(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,               -- exercise_started | exercise_done | lab_started | lab_submitted | lab_graded
    ref        TEXT NOT NULL,               -- exercício (ou envio) de origem
    at         REAL NOT NULL,
    title      TEXT NOT NULL DEFAULT '',
    score      REAL,                        -- 0..10 quando houve avaliação
    detail_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE (session_id, kind, ref)
);
