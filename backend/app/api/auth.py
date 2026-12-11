from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, SecretStr

from app.security import sessions
from app.security.auth import LEGACY_SESSION_COOKIE, SESSION_COOKIE, is_remote, require_csrf_header, session_token

router = APIRouter(prefix="/api/auth", tags=["auth"])


class Credentials(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: SecretStr


@router.post("/login", dependencies=[Depends(require_csrf_header)])
def login(creds: Credentials, request: Request, response: Response):
    settings = request.app.state.settings
    limiter = request.app.state.login_limiter
    if wait := limiter.acquire(creds.username):
        raise HTTPException(429, f"Too many login attempts. Try again in {wait} s.", headers={"retry-after": str(wait)})
    token = sessions.login(creds.username, creds.password.get_secret_value(), settings.session_ttl_s, is_remote(request))
    if token is None:
        raise HTTPException(401, "Wrong username or password")
    limiter.success(creds.username)
    response.set_cookie(SESSION_COOKIE, token, max_age=settings.session_ttl_s, httponly=True, samesite="strict",
                        secure=settings.cookie_secure, path="/api")
    return {"username": creds.username}


@router.post("/logout", dependencies=[Depends(require_csrf_header)])
async def logout(request: Request, response: Response):
    sessions.logout(session_token(request))
    runners = getattr(request.app.state, "runners", None)
    if runners is not None:
        await runners.reset_modes()   # the permission modes chosen in the chat end with the login
    response.delete_cookie(SESSION_COOKIE, path="/api")
    response.delete_cookie(LEGACY_SESSION_COOKIE, path="/api")
    return {"ok": True}


@router.get("/me")
def me(request: Request):
    remote = is_remote(request)
    user = sessions.user_for_token(session_token(request), remote)
    if user is None:
        raise HTTPException(401, {"message": "Not logged in", "setup_required": not sessions.has_users(), "remote": remote})
    return {"username": user, "remote": remote}
