import logging
from pathlib import Path

import httpx

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.api import ai_settings, canvas, chat, codelab, documents, exercises, health, study, workspace
from app.config import default_db_path
from app.infra.canvas_repo import CanvasRepository
from app.infra.codelab_repo import CodeLabRepository
from app.infra.conversations_repo import ConversationRepository
from app.infra.db import Database
from app.infra.documents_repo import DocumentRepository
from app.infra.secrets import KeyringSecretStore, SecretStore
from app.infra.settings_repo import SettingsRepository
from app.providers.catalog import Catalog, load_catalog
from app.providers.registry import ProviderRegistry, default_registry
from app.services.ai_settings import AiSettingsService
from app.services.canvas import CanvasService
from app.services.codelab import CodeLabService
from app.services.chat import ChatService
from app.services.chunking import CHUNKER_VERSION
from app.services.exercises import ExerciseService
from app.services.ingestion import Executor, IngestionService, spawn_thread
from app.services.retrieval import Bm25Retriever
from app.services.study import StudyService
from app.services.workspace import WorkspaceService

STATIC_DIR = Path(__file__).resolve().parent / "static"
KEY_CHUNKER_VERSION = "chunker_version"


def create_app(
    token: str,
    db_path: Path | None = None,
    executor: Executor = spawn_thread,
    secrets: SecretStore | None = None,
    registry: ProviderRegistry | None = None,
    catalog: Catalog | None = None,
    canvas_transport: httpx.BaseTransport | None = None,
) -> FastAPI:
    """Monta a aplicação. `executor` define como a ingestão roda (thread; inline nos testes)."""
    # Sem docs/openapi públicos: a API é de uso interno do próprio programa.
    app = FastAPI(
        title="estudoTron 3000 backend",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.token = token

    db = Database(db_path or default_db_path())
    repo = DocumentRepository(db)
    settings = SettingsRepository(db)
    conversations = ConversationRepository(db)
    catalog = catalog or load_catalog()

    ingestion = IngestionService(repo, executor)
    workspace_service = WorkspaceService(repo, ingestion)
    secret_store = secrets or KeyringSecretStore()
    ai = AiSettingsService(catalog, registry or default_registry(), settings, secret_store)
    canvas_service = CanvasService(
        repo, CanvasRepository(db), settings, secret_store, ingestion,
        cache_dir=db.path.parent / "canvas_cache", transport=canvas_transport,
    )
    canvas_service.sweep()  # limpeza do cache temporário na abertura
    logging.getLogger("httpx").setLevel(logging.WARNING)  # as URLs assinadas dos arquivos não vão para o log

    app.state.workspace = workspace_service
    app.state.canvas = canvas_service
    app.state.ai_settings = ai
    app.state.conversations = conversations
    retriever = Bm25Retriever(repo)
    app.state.chat = ChatService(workspace_service, retriever, conversations, ai, catalog.chat)
    app.state.exercises = ExerciseService(workspace_service, repo, retriever, ai, catalog.chat)
    app.state.codelab = CodeLabService(workspace_service, repo, CodeLabRepository(db), retriever, ai, catalog.chat)

    app.state.study = StudyService(db, settings)  # pausa sessões que ficaram abertas

    # Manutenção na abertura: respostas interrompidas, indexações pendentes e mudança de chunking.
    conversations.mark_streaming_as_cancelled()
    if settings.get(KEY_CHUNKER_VERSION) != str(CHUNKER_VERSION):
        ingestion.reindex_all()
        settings.set(KEY_CHUNKER_VERSION, str(CHUNKER_VERSION))
    else:
        ingestion.resume_pending()

    app.include_router(health.router)
    app.include_router(workspace.router)
    app.include_router(canvas.router)
    app.include_router(documents.router)
    app.include_router(ai_settings.router)
    app.include_router(chat.router)
    app.include_router(exercises.router)
    app.include_router(codelab.router)
    app.include_router(study.router)

    # Visualizador PDF.js (arquivos estáticos públicos, sem dados do usuário).
    app.mount("/viewer", StaticFiles(directory=STATIC_DIR / "viewer", html=True), name="viewer")
    return app
