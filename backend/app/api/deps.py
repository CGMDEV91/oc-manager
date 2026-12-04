from fastapi import Request

from app.config import Settings
from app.security.crypto import CredentialCipher


def get_cipher(request: Request) -> CredentialCipher:
    return request.app.state.cipher


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings
