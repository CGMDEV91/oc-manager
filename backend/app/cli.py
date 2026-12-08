"""Admin commands:
  python -m app.cli set-password <username>
  python -m app.cli backup <file>
  python -m app.cli restore <file> [--replace]
"""
import getpass
import sys
from pathlib import Path

from app.config import get_settings
from app.database import init_engine, session_scope
from app.main import run_migrations
from app.security import sessions
from app.security.crypto import CredentialCipher
from app.services import backup


def _set_password(username: str) -> int:
    if sys.stdin.isatty():
        print("No strength rule is forced: protecting your local environment is up to you.")
        password = getpass.getpass("New password: ")
        if password != getpass.getpass("Repeat password: "):
            print("Passwords do not match")
            return 1
    else:
        password = sys.stdin.readline().rstrip("\r\n")
    try:
        sessions.set_password(username, password)
    except ValueError as exc:
        print(exc)
        return 1
    print(f"Password set for '{username}'")
    return 0


def main(argv: list[str]) -> int:
    command, args = (argv[0], argv[1:]) if argv else ("", [])
    valid = (command in ("set-password", "backup") and len(args) == 1) or \
            (command == "restore" and args and args[1:] in ([], ["--replace"]))
    if not valid:
        print(__doc__)
        return 2
    settings = get_settings()
    init_engine(settings.db_url)
    run_migrations(settings.db_url)
    if command == "set-password":
        return _set_password(args[0])
    cipher = CredentialCipher(settings.master_key.get_secret_value())
    path = Path(args[0])
    try:
        with session_scope() as s:
            if command == "backup":
                path.write_bytes(backup.export_blob(s, cipher))
                print(f"Backup written to {path}")
            else:
                counts = backup.restore_blob(s, cipher, path.read_bytes(), replace="--replace" in args)
                print("Restored: " + ", ".join(f"{k}={v}" for k, v in counts.items()))
    except (backup.BackupError, OSError) as exc:
        print(exc)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
