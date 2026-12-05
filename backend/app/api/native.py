"""Claude (Anthropic Messages API) and OpenAI (Responses / Chat Completions) routes for OpenCode's native SDKs."""
import json

from fastapi import APIRouter, Depends, Request

from app.security.auth import require_proxy_token
from app.services import clients
from app.services.errors import openai_error
from app.services.passthrough import anthropic_error

anthropic_router = APIRouter(prefix="/anthropic/v1", tags=["anthropic"], dependencies=[Depends(require_proxy_token)])
openai_router = APIRouter(prefix="/openai/v1", tags=["openai-native"], dependencies=[Depends(require_proxy_token)])
openrouter_router = APIRouter(prefix="/openrouter/v1", tags=["openrouter"], dependencies=[Depends(require_proxy_token)])


async def _json(request: Request) -> dict | None:
    try:
        body = json.loads(await request.body())
    except ValueError:
        return None
    return body if isinstance(body, dict) and isinstance(body.get("model"), str) else None


@anthropic_router.post("/messages")
async def messages(request: Request):
    body = await _json(request)
    if body is None or not isinstance(body.get("messages"), list):
        return anthropic_error(400, "'model' and 'messages' are required", "invalid_request_error")
    headers = {k: request.headers[k] for k in ("anthropic-version", "anthropic-beta") if k in request.headers}
    return await request.app.state.passthrough.handle("anthropic", "messages", body, headers,
                                                      clients.detect(request.headers))


@anthropic_router.post("/messages/count_tokens")
async def count_tokens(request: Request):
    body = await _json(request)
    if body is None or not isinstance(body.get("messages"), list):
        return anthropic_error(400, "'model' and 'messages' are required", "invalid_request_error")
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
