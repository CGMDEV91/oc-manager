"""Bearer-token checks. /v1/* uses OCM_API_TOKEN; /api/* uses OCM_ADMIN_TOKEN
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


SESSION_COOKIE = "ocm_session"
CSRF_HEADER = "x-ocm-csrf"
# Names before 0.4.0, still accepted so a session or a tab opened before the update keeps working.
LEGACY_SESSION_COOKIE = "fam_session"
LEGACY_CSRF_HEADER = "x-fam-csrf"
# Set by the remote access agent on everything that comes from the website (never taken from the browser).
REMOTE_HEADER = "x-ocm-remote"


def is_remote(request: Request) -> bool:
    return REMOTE_HEADER in request.headers


def require_local(request: Request) -> None:
    if is_remote(request):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Remote access can only be managed on the computer itself.")


def session_token(request: Request) -> str | None:
    return request.cookies.get(SESSION_COOKIE) or request.cookies.get(LEGACY_SESSION_COOKIE)


def require_admin(request: Request) -> None:
    """Management API: the admin bearer token (scripts) or a dashboard session cookie."""
    settings = request.app.state.settings
    bearer = _bearer(request)
    if bearer:
        if hmac.compare_digest(bearer, settings.admin_token.get_secret_value()):
            return
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin token")
    if sessions.user_for_token(session_token(request), is_remote(request)) is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not logged in")
    require_csrf_header(request)


def require_csrf_header(request: Request) -> None:
    # A custom header forces a CORS preflight, which only the dashboard origin passes. SameSite alone
    # is not enough: other apps on other localhost ports count as the same site.
    if request.method not in ("GET", "HEAD", "OPTIONS") and "1" not in (
            request.headers.get(CSRF_HEADER), request.headers.get(LEGACY_CSRF_HEADER)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Missing CSRF header")


def proxy_auth_response():
    return openai_error(401, "Invalid local token. Check OCM_API_TOKEN in OpenCode's environment (after an update, open a new terminal).",
                        "authentication_error", "invalid_api_key")
