"""Dashboard users (argon2id) and server-side sessions, so logout really revokes."""
import hashlib
import secrets
from datetime import timedelta

from argon2 import PasswordHasher
from argon2.exceptions import Argon2Error, InvalidHashError
from sqlalchemy import delete, select

from app.database import session_scope
from app.models import DashboardSession, DashboardUser
from app.utils import as_utc, utcnow

_hasher = PasswordHasher()
_DUMMY_HASH = _hasher.hash("timing-equalizer")


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def set_password(username: str, password: str) -> None:
    """Creates or updates the dashboard user and revokes its sessions."""
    if not password:
        raise ValueError("Password cannot be empty")
    with session_scope() as s:
        user = s.scalar(select(DashboardUser).where(DashboardUser.username == username))
        if user is None:
            user = DashboardUser(username=username, password_hash="")
            s.add(user)
        user.password_hash = _hasher.hash(password)
        s.flush()
        s.execute(delete(DashboardSession).where(DashboardSession.user_id == user.id))


def login(username: str, password: str, ttl_s: int, remote: bool = False) -> str | None:
    with session_scope() as s:
        user = s.scalar(select(DashboardUser).where(DashboardUser.username == username))
        try:
            _hasher.verify(user.password_hash if user else _DUMMY_HASH, password)
        except (Argon2Error, InvalidHashError):
            return None
        if user is None:
            return None
        s.execute(delete(DashboardSession).where(DashboardSession.expires_at < utcnow()))
        token = secrets.token_urlsafe(32)
        s.add(DashboardSession(token_hash=_hash_token(token), user_id=user.id,
                               expires_at=utcnow() + timedelta(seconds=ttl_s), remote=remote))
        return token


def user_for_token(token: str | None, remote: bool = False) -> str | None:
    """A session only works the way it was opened: on this computer, or through remote access."""
    if not token:
        return None
    with session_scope() as s:
        sess = s.get(DashboardSession, _hash_token(token))
        if sess is None or as_utc(sess.expires_at) <= utcnow() or sess.remote != remote:
            return None
        return s.get(DashboardUser, sess.user_id).username


def logout(token: str | None) -> None:
    if token:
        with session_scope() as s:
            s.execute(delete(DashboardSession).where(DashboardSession.token_hash == _hash_token(token)))


def revoke_remote() -> None:
    """Signs out every session opened through remote access; the ones on this computer stay."""
    with session_scope() as s:
        s.execute(delete(DashboardSession).where(DashboardSession.remote.is_(True)))


def has_users() -> bool:
    with session_scope() as s:
        return s.scalar(select(DashboardUser.id).limit(1)) is not None
