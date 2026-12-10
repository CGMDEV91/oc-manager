"""Claude (Anthropic Messages API) and OpenAI (Responses / Chat Completions) routes for OpenCode's native SDKs."""
import json

from fastapi import APIRouter, Depends, Request

from app.security.auth import require_proxy_token
from app.services import anthropic_bridge, clients
from app.services.autoswitch import AUTOSWITCH_ID, AUTOSWITCH_IDS, OFF_MESSAGE
from app.services.errors import openai_error
from app.services.passthrough import anthropic_error

anthropic_router = APIRouter(prefix="/anthropic/v1", tags=["anthropic"], dependencies=[Depends(require_proxy_token)])
openai_router = APIRouter(prefix="/openai/v1", tags=["openai-native"], dependencies=[Depends(require_proxy_token)])
openrouter_router = APIRouter(prefix="/openrouter/v1", tags=["openrouter"], dependencies=[Depends(require_proxy_token)])
autoswitch_router = APIRouter(prefix="/autoswitch/v1", tags=["autoswitch"], dependencies=[Depends(require_proxy_token)])
compat_router = APIRouter(prefix="/p/{provider}/v1", tags=["free-providers"], dependencies=[Depends(require_proxy_token)])


async def _json(request: Request) -> dict | None:
    try:
        body = json.loads(await request.body())
    except ValueError:
        return None
    return body if isinstance(body, dict) and isinstance(body.get("model"), str) else None


def _bridged(request: Request, model: str):
    """(provider, None) for a model of another provider that may be translated, (None, error) when it may not,
    (None, None) for a Claude model or an unknown one: those keep the untouched route."""
    provider = anthropic_bridge.provider_of(model)
    if provider not in anthropic_bridge.PROVIDERS:
        return None, None
    settings = request.app.state.settings
    if not (settings.claude_bridge and model in settings.claude_models):
        return None, anthropic_error(400, f"'{model}' is not enabled for Claude Code. Enable it on the Claude Code page "
                                     "of the dashboard.", "invalid_request_error")
    return provider, None


@anthropic_router.post("/messages")
async def messages(request: Request):
    body = await _json(request)
    if body is None or not isinstance(body.get("messages"), list):
        return anthropic_error(400, "'model' and 'messages' are required", "invalid_request_error")
    if body["model"] in AUTOSWITCH_IDS:
        return await request.app.state.autoswitch.messages(body, clients.detect(request.headers))
    if body["model"].startswith("oc:"):   # a model of the person's own OpenCode providers (the dashboard chat's Claude Code)
        found = request.app.state.runners.own_model(body["model"])
        if found is None:
            return anthropic_error(404, f"'{body['model']}' is not one of your OpenCode providers' models right now "
                                   "(the runner sends them while it is connected).", "not_found_error")
        return await request.app.state.bridge.handle_own(body, *found)
    provider, refused = _bridged(request, body["model"])
    if refused:
        return refused
    if provider:
        return await request.app.state.bridge.handle(provider, body, clients.detect(request.headers))
    headers = {k: request.headers[k] for k in ("anthropic-version", "anthropic-beta") if k in request.headers}
    return await request.app.state.passthrough.handle("anthropic", "messages", body, headers,
                                                      clients.detect(request.headers))


@anthropic_router.post("/messages/count_tokens")
async def count_tokens(request: Request):
    body = await _json(request)
    if body is None or not isinstance(body.get("messages"), list):
        return anthropic_error(400, "'model' and 'messages' are required", "invalid_request_error")
    if body["model"] in AUTOSWITCH_IDS:
        if not request.app.state.settings.auto_switch_free:
            return anthropic_error(403, OFF_MESSAGE, "permission_error", "autoswitch_disabled")
        return {"input_tokens": anthropic_bridge.estimate_tokens(body)}
    if body["model"].startswith("oc:"):
        return {"input_tokens": anthropic_bridge.estimate_tokens(body)}
    provider, refused = _bridged(request, body["model"])
    if refused:
        return refused
    if provider:   # other providers do not count for us: a rough local figure
        return {"input_tokens": anthropic_bridge.estimate_tokens(body)}
    headers = {k: request.headers[k] for k in ("anthropic-version", "anthropic-beta") if k in request.headers}
    return await request.app.state.passthrough.count_tokens(body, headers)


@openai_router.post("/responses")
async def responses(request: Request):
    body = await _json(request)
    if body is None or "input" not in body:
        return openai_error(400, "'model' and 'input' are required", "invalid_request_error", "invalid_request")
    return await request.app.state.passthrough.handle("openai", "responses", body, {}, clients.detect(request.headers))


@openai_router.post("/chat/completions")
async def chat_completions(request: Request):
    body = await _json(request)
    if body is None or not isinstance(body.get("messages"), list):
        return openai_error(400, "'model' and 'messages' are required", "invalid_request_error", "invalid_request")
    return await request.app.state.passthrough.handle("openai", "chat", body, {}, clients.detect(request.headers))


@openrouter_router.post("/chat/completions")
async def openrouter_chat(request: Request):
    body = await _json(request)
    if body is None or not isinstance(body.get("messages"), list):
        return openai_error(400, "'model' and 'messages' are required", "invalid_request_error", "invalid_request")
    return await request.app.state.passthrough.handle("openrouter", "chat", body, {}, clients.detect(request.headers))


@compat_router.post("/chat/completions")
async def compat_chat(provider: str, request: Request):
    from app.providers.compat import CATALOG
    if provider not in CATALOG:
        return openai_error(404, f"Unknown provider '{provider}'.", "invalid_request_error", "unknown_provider")
    body = await _json(request)
    if body is None or not isinstance(body.get("messages"), list):
        return openai_error(400, "'model' and 'messages' are required", "invalid_request_error", "invalid_request")
    return await request.app.state.passthrough.handle(provider, "chat", body, {}, clients.detect(request.headers))


@autoswitch_router.post("/chat/completions")
async def autoswitch_chat(request: Request):
    body = await _json(request)
    if body is None or not isinstance(body.get("messages"), list):
        return openai_error(400, "'model' and 'messages' are required", "invalid_request_error", "invalid_request")
    if body["model"] not in AUTOSWITCH_IDS:
        return openai_error(400, f"This section only has the model '{AUTOSWITCH_ID}'.", "invalid_request_error", "wrong_section")
    return await request.app.state.autoswitch.chat(body, clients.detect(request.headers))
