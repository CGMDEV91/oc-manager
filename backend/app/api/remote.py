"""Remote page: turn remote access on or off, the token to paste on the website, and the website's address."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_app_settings, get_cipher
from app.config import Settings
from app.database import get_db
from app.security import sessions
from app.security.auth import require_admin, require_local
from app.security.crypto import CredentialCipher
from app.services import remote
from app.services import remote_protocol as p

router = APIRouter(prefix="/api/remote", tags=["remote"], dependencies=[Depends(require_local), Depends(require_admin)])


class RemoteUpdate(BaseModel):
    enabled: bool | None = None
    relay_url: str | None = Field(None, max_length=200)
    access_key: str | None = Field(None, max_length=200, description="'' removes it")


OLD_SITES = ("opencodemanager.dev",)   # the website before the rename to OpenCode Harbor


def _relay(cfg: dict, settings: Settings) -> str:
    """The website this dashboard connects to: opencodeharbor.dev, fixed in the dashboard. A different address only
    comes from OCH_REMOTE_RELAY_URL (trying a local copy of the website) or one saved by an older version."""
    stored = cfg["relay_url"] or ""
    return settings.remote_relay_url if not stored or any(site in stored for site in OLD_SITES) else stored


def _view(request: Request, settings: Settings, cfg: dict) -> dict:
    agent: remote.RemoteAgent = request.app.state.remote
    token = cfg["token"]
    return {"enabled": cfg["enabled"], "relay_url": _relay(cfg, settings),
            "default_relay_url": settings.remote_relay_url, "has_access_key": bool(cfg["access_key"]),
            "has_token": p.is_token(token), "tunnel": p.tunnel_id(token) if p.is_token(token) else None, **agent.status()}


async def _sign_out_remote(request: Request) -> None:
    await request.app.state.remote.revoke()
    sessions.revoke_remote()


async def _apply(request: Request, settings: Settings, cfg: dict) -> None:
    await request.app.state.remote.apply(cfg["enabled"], _relay(cfg, settings), cfg["token"], cfg["access_key"])


@router.get("")
def get_remote(request: Request, db: Session = Depends(get_db), cipher: CredentialCipher = Depends(get_cipher),
               settings: Settings = Depends(get_app_settings)):
    return _view(request, settings, remote.load(db, cipher))


@router.put("")
async def update_remote(body: RemoteUpdate, request: Request, db: Session = Depends(get_db),
                        cipher: CredentialCipher = Depends(get_cipher), settings: Settings = Depends(get_app_settings)):
    cfg = remote.load(db, cipher)
    before = dict(cfg)
    if body.relay_url is not None:
        if body.relay_url.strip() == "":
            cfg["relay_url"] = ""
        else:
            origin = remote.relay_origin(body.relay_url)
            if not origin:
                raise HTTPException(422, "The website address must start with https:// (only the address, no path).")
            cfg["relay_url"] = origin
    if body.access_key is not None:
        cfg["access_key"] = body.access_key.strip() or None
    if body.enabled is not None:
        cfg["enabled"] = body.enabled
        if body.enabled and not p.is_token(cfg["token"]):
            cfg["token"] = p.new_token()
    if cfg["enabled"] and not _relay(cfg, settings):
        raise HTTPException(422, "Add the address of the OpenCode Harbor website first.")
    remote.save(db, cipher, cfg)
    if body.enabled is False or before["relay_url"] != cfg["relay_url"]:
        await _sign_out_remote(request)
    await _apply(request, settings, cfg)
    return _view(request, settings, cfg)


@router.get("/token")
def get_token(db: Session = Depends(get_db), cipher: CredentialCipher = Depends(get_cipher)):
    token = remote.load(db, cipher)["token"]
    if not p.is_token(token):
        raise HTTPException(404, "No token yet: turn remote access on.")
    return {"token": token}


@router.post("/token")
async def new_token(request: Request, db: Session = Depends(get_db), cipher: CredentialCipher = Depends(get_cipher),
                    settings: Settings = Depends(get_app_settings)):
    """A new token: the old one stops working, and browsers connected with it are signed out."""
    cfg = remote.load(db, cipher)
    cfg["token"] = p.new_token()
    remote.save(db, cipher, cfg)
    await _sign_out_remote(request)
    await _apply(request, settings, cfg)
    return {"token": cfg["token"], **_view(request, settings, cfg)}
