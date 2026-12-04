"""Bearer-token checks. /v1/* uses FAM_API_TOKEN; /api/* uses FAM_ADMIN_TOKEN
(Phase 3 adds a cookie session for the dashboard)."""
import hmac

from fastapi import HTTPException, Request, status

from app.security import sessions
from app.services.errors import openai_error


def _bearer(request: Request) -> str:
    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        return header[7:].strip()
    return request.headers.get("x-api-key", "")


class ProxyAuthError(Exception):
    pass


def require_proxy_token(request: Request) -> None:
    settings = request.app.state.settings
    if not hmac.compare_digest(_bearer(request), settings.api_token.get_secret_value()):
        raise ProxyAuthError()


SESSION_COOKIE = "fam_session"
CSRF_HEADER = "x-fam-csrf"


def require_admin(request: Request) -> None:
    """Management API: the admin bearer token (scripts) or a dashboard session cookie."""
    settings = request.app.state.settings
    bearer = _bearer(request)
    if bearer:
        if hmac.compare_digest(bearer, settings.admin_token.get_secret_value()):
            return
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin token")
    if sessions.user_for_token(request.cookies.get(SESSION_COOKIE)) is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not logged in")
    require_csrf_header(request)


def require_csrf_header(request: Request) -> None:
    # A custom header forces a CORS preflight, which only the dashboard origin passes. SameSite alone
    # is not enough: other apps on other localhost ports count as the same site.
    if request.method not in ("GET", "HEAD", "OPTIONS") and request.headers.get(CSRF_HEADER) != "1":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Missing CSRF header")


def proxy_auth_response():
    return openai_error(401, "Invalid local token. Check FAM_API_TOKEN in OpenCode's environment.",
                        "authentication_error", "invalid_api_key")
