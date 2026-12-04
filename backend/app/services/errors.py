"""OpenAI-format error responses (what OpenCode's TUI renders)."""
from fastapi.responses import JSONResponse


def openai_error_body(message: str, type_: str, code: str | None = None, **extra) -> dict:
    err = {"message": message, "type": type_, "param": None, "code": code}
    err.update(extra)
    return {"error": err}


def openai_error(status: int, message: str, type_: str, code: str | None = None,
                 headers: dict[str, str] | None = None, **extra) -> JSONResponse:
    return JSONResponse(status_code=status, content=openai_error_body(message, type_, code, **extra), headers=headers)
