import logging
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from alembic import command
from alembic.config import Config
from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api import accounts, agents, auth, bundles, health, models, native, notifications, openai_compat, office, remote as remote_api, stats, store, usage
from app.api import settings as settings_api
from app.config import Settings, get_settings
from app.database import init_engine, session_scope
from app.logging_setup import log, setup_logging
from app.providers.registry import configure_adapters
from app.security.auth import ProxyAuthError, proxy_auth_response
from app.security.crypto import CredentialCipher
from app.security.headers import SecurityHeadersMiddleware
from app.security.rate_limit import LoginLimiter
from app.security.redaction import register_secret
from app.services import opencode_sync, background, notification_service, remote, retention, runners, ui_settings
from app.services.notification_service import WebhookNotifier
from app.services.office_hub import OfficeHub
from app.services.anthropic_bridge import Bridge
from app.services.autoswitch import AutoSwitch
from app.services.passthrough import PassThrough, anthropic_error
from app.services.proxy import Proxy

logger = logging.getLogger("och")
BACKEND_DIR = Path(__file__).resolve().parent.parent


def run_migrations(db_url: str) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        for secret in (settings.master_key, settings.api_token, settings.admin_token):
            register_secret(secret.get_secret_value())
        configure_adapters(settings)
        init_engine(settings.db_url)
        run_migrations(settings.db_url)
        app.state.settings = settings
        app.state.login_limiter = LoginLimiter()
        app.state.office = OfficeHub()
        app.state.runners = runners.RunnerHub()
        app.state.office_limit = office.RateLimit()
        app.state.setting_defaults = ui_settings.defaults_from(settings)
        with session_scope() as s:
            ui_settings.apply(settings, ui_settings.load(s), app.state.setting_defaults)
        app.state.cipher = CredentialCipher(settings.master_key.get_secret_value())
        app.state.http = httpx.AsyncClient(timeout=httpx.Timeout(settings.upstream_timeout_s, connect=15.0))
        app.state.proxy = Proxy(settings, app.state.cipher, app.state.http)
        app.state.passthrough = PassThrough(app.state.proxy)
        app.state.bridge = Bridge(app.state.proxy)
        app.state.autoswitch = AutoSwitch(settings, app.state.proxy, app.state.passthrough, app.state.bridge)
        notification_service.configure([WebhookNotifier(settings.webhook_url, settings.webhook_enabled)])
        # The OpenCode file must match the database after an update (a migration may have renamed models).
        with session_scope() as s:
            result = opencode_sync.sync(s, settings)
        if not result.ok:
            log(logger, logging.WARNING, "opencode_sync_failed", error=result.error)
        with session_scope() as s:
            log(logger, logging.INFO, "logs_pruned", mode=retention.mode_of(s), **retention.prune(s, at_start=True))
        tasks = background.start(settings, app.state.cipher, app.state.http)
        app.state.remote = remote.RemoteAgent(settings.remote_target, settings.dashboard_host)
        with session_scope() as s:
            cfg = remote.load(s, app.state.cipher)
        await app.state.remote.apply(cfg["enabled"], remote.effective_relay(cfg["relay_url"], settings.remote_relay_url), cfg["token"], cfg["access_key"])
        log(logger, logging.INFO, "started", host=settings.host, port=settings.port,
            recovery_interval_s=settings.recovery_interval_s, webhook_enabled=settings.webhook_enabled)
        try:
            yield
        finally:
            await app.state.remote.stop()
            for t in tasks:
                t.cancel()
            await app.state.http.aclose()

    # No interactive docs: they would load third-party scripts and describe the API to anyone local.
    app = FastAPI(title="OpenCode Harbor", version="0.1.0", lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)

    app.add_middleware(CORSMiddleware, allow_origins=[settings.frontend_origin], allow_credentials=True,
                       allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
                       allow_headers=["content-type", "x-och-csrf", "x-ocm-csrf", "x-fam-csrf"])

    hosts = [*settings.allowed_hosts, settings.dashboard_host, "oc-manager.localhost", urlsplit(settings.public_base_url).hostname or "127.0.0.1"]   # the old name only redirects (nginx)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)
    app.add_middleware(SecurityHeadersMiddleware)

    @app.middleware("http")
    async def _claude_requests(request: Request, call_next):
        # The Office learns only that a Claude Code request is running, to tell thinking from a closed window.
        if request.url.path != "/anthropic/v1/messages" or request.method != "POST":
            return await call_next(request)
        hub = request.app.state.office
        hub.claude_request(True)
        try:
            response = await call_next(request)
        except BaseException:
            hub.claude_request(False)
            raise
        inner = response.body_iterator

        async def body():
            try:
                async for chunk in inner:
                    yield chunk
            finally:
                hub.claude_request(False)
        response.body_iterator = body()
        return response

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError):
        # FastAPI's default echoes the submitted input, which can contain API keys or passwords.
        errors = [{k: e[k] for k in ("type", "loc", "msg") if k in e} for e in exc.errors()]
        return JSONResponse(status_code=422, content={"detail": jsonable_encoder(errors)})

    @app.exception_handler(ProxyAuthError)
    async def _proxy_auth(request: Request, __: ProxyAuthError):
        if request.url.path.startswith("/anthropic/"):
            return anthropic_error(401, "Invalid local token. Check OCH_API_TOKEN in OpenCode's environment (after an update, open a new terminal).",
                                   "authentication_error")
        return proxy_auth_response()

    for r in (health.router, openai_compat.router, native.anthropic_router, native.openai_router, native.openrouter_router, native.compat_router, native.autoswitch_router, accounts.router, models.router, usage.router, notifications.router,
              settings_api.router, auth.router, stats.router,
              office.ingest_router, office.router, store.router, bundles.router, remote_api.router, agents.router, agents.ws_router):
        app.include_router(r)
    return app


def main() -> None:  # pragma: no cover
    import uvicorn
    setup_logging()
    s = get_settings()
    uvicorn.run(create_app(s), host=s.host, port=s.port, log_config=None, access_log=False,
                timeout_graceful_shutdown=3)  # open office streams must not delay a restart


if __name__ == "__main__":  # pragma: no cover
    main()
