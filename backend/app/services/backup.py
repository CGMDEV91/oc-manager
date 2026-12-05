"""Encrypted backup of all data (one Fernet blob with FAM_MASTER_KEY) and its restore."""
import json
from datetime import datetime

from sqlalchemy import DateTime, func, select
from sqlalchemy.orm import Session

from app.database import Base
from app.security.crypto import CredentialCipher
from app.utils import utcnow

EXCLUDED_TABLES = {"dashboard_users", "dashboard_sessions", "store_items"}  # the catalogue is only a cache
VERSION = 1


class BackupError(Exception):
    pass


def _tables():
    return [t for t in Base.metadata.sorted_tables if t.name not in EXCLUDED_TABLES]


def export_blob(session: Session, cipher: CredentialCipher) -> bytes:
    tables = {t.name: [dict(r._mapping) for r in session.execute(select(t))] for t in _tables()}
    payload = {"version": VERSION, "created_at": utcnow(), "tables": tables}
    return cipher.encrypt_bytes(json.dumps(payload, default=str).encode())


def restore_blob(session: Session, cipher: CredentialCipher, blob: bytes, replace: bool = False) -> dict[str, int]:
    """Loads a backup in one transaction. Refuses to overwrite existing accounts unless replace=True."""
    try:
        payload = json.loads(cipher.decrypt_bytes(blob.strip()))
    except Exception as exc:
        raise BackupError("Cannot read the backup: wrong FAM_MASTER_KEY or damaged file") from exc
    if payload.get("version") != VERSION:
        raise BackupError(f"Unsupported backup version: {payload.get('version')}")
    accounts = Base.metadata.tables["accounts"]
    if session.scalar(select(func.count()).select_from(accounts)) and not replace:
        raise BackupError("The database already has accounts. Use --replace to overwrite it.")
    for table in reversed(_tables()):
        session.execute(table.delete())
    counts = {}
    for table in _tables():
        rows = payload["tables"].get(table.name, [])
        for row in rows:
            for col in table.columns:
                if isinstance(col.type, DateTime) and isinstance(row.get(col.name), str):
                    row[col.name] = datetime.fromisoformat(row[col.name])
        if rows:
            session.execute(table.insert(), rows)
        counts[table.name] = len(rows)
    return counts
