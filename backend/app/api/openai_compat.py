import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from app.security.auth import require_proxy_token
from app.services import clients
from app.services.errors import openai_error

router = APIRouter(prefix="/v1", tags=["openai"], dependencies=[Depends(require_proxy_token)])


@router.get("/models")
def models(request: Request):
    return JSONResponse(request.app.state.proxy.list_models())


@router.post("/chat/completions")
async def chat_completions(request: Request):
    try:
        body = json.loads(await request.body())
    except ValueError:
        return openai_error(400, "Invalid JSON body", "invalid_request_error", "invalid_json")
    if not isinstance(body, dict) or not isinstance(body.get("messages"), list):
        return openai_error(400, "'model' and 'messages' are required", "invalid_request_error", "invalid_request")
    return await request.app.state.proxy.chat(body, clients.detect(request.headers))
