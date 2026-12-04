"""Credential encryption at rest (Fernet = AES-128-CBC + HMAC-SHA256)."""
import hashlib
import hmac

from cryptography.fernet import Fernet, InvalidToken

from app.security.redaction import register_secret


class CryptoError(Exception):
    pass


class CredentialCipher:
    def __init__(self, master_key: str):
        try:
            self._fernet = Fernet(master_key.encode())
        except (ValueError, TypeError) as exc:  # pragma: no cover - message only
            raise CryptoError(
                "FAM_MASTER_KEY must be a Fernet key. Generate one with: "
                "python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'"
            ) from exc
        self._mac_key = hashlib.sha256(b"fam-fingerprint:" + master_key.encode()).digest()

    def encrypt(self, secret: str) -> str:
        register_secret(secret)
        return self._fernet.encrypt(secret.encode()).decode()

    def decrypt(self, token: str) -> str:
        try:
            secret = self._fernet.decrypt(token.encode()).decode()
        except InvalidToken as exc:
            raise CryptoError("Cannot decrypt credential: wrong FAM_MASTER_KEY or corrupted data") from exc
        register_secret(secret)
        return secret

    def encrypt_bytes(self, data: bytes) -> bytes:
        return self._fernet.encrypt(data)

    def decrypt_bytes(self, token: bytes) -> bytes:
        return self._fernet.decrypt(token)

    def fingerprint(self, secret: str) -> str:
        """Keyed hash used to detect the same key registered twice, without storing it in clear."""
        return hmac.new(self._mac_key, secret.encode(), hashlib.sha256).hexdigest()


def last4(secret: str) -> str:
    return secret[-4:] if len(secret) >= 8 else "****"
