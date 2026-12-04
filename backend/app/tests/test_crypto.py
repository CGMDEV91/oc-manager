import pytest
from cryptography.fernet import Fernet

from app.security.crypto import CredentialCipher, CryptoError, last4
from app.security.redaction import redact


def test_roundtrip_and_ciphertext_hides_key():
    c = CredentialCipher(Fernet.generate_key().decode())
    tok = c.encrypt("AIzaSySECRETSECRETSECRET1234")
    assert "SECRET" not in tok
    assert c.decrypt(tok) == "AIzaSySECRETSECRETSECRET1234"


def test_wrong_master_key_fails():
    tok = CredentialCipher(Fernet.generate_key().decode()).encrypt("AIzaSyAAAAAAAAAAAAAAAAAAAAA")
    with pytest.raises(CryptoError):
        CredentialCipher(Fernet.generate_key().decode()).decrypt(tok)


def test_fingerprint_stable_and_keyed():
    k = Fernet.generate_key().decode()
    a, b = CredentialCipher(k), CredentialCipher(k)
    assert a.fingerprint("x" * 20) == b.fingerprint("x" * 20)
    assert CredentialCipher(Fernet.generate_key().decode()).fingerprint("x" * 20) != a.fingerprint("x" * 20)


def test_last4_and_redaction_patterns():
    assert last4("AIzaSy0123456789abcd") == "abcd"
    text = ("key=AIzaSyFAKEfakeFAKEfakeFAKEfakeFAKE0000 new=AQ.FAKEfakeFAKEfakeFAKEfake00 "
            "Authorization: Bearer fakefakefakefake1")
    out = redact(text)
    assert "AIzaSyFAKE" not in out and "AQ.FAKE" not in out and "fakefakefakefake1" not in out
