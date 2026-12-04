"""Account lifecycle and the quota-scope rules (rule 2)."""
from app.services import model_names
import re
import unicodedata

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Account, ModelAlias
from app.models.provider import AccountStatus, ProviderKind, Tier
from app.providers.registry import get_adapter
from app.security.crypto import CredentialCipher, last4
from app.utils import utcnow

LEGAL_NOTICE_VERSION = "gemini-free-2026-12-03-en"
LEGAL_NOTICE_TEXT = (
    "Google enforces Gemini rate limits per Google Cloud project, not per API key. It is not confirmed that "
    "Google allows one person to chain several free projects to add up quota, and its terms forbid attempting "
    "to circumvent API limits (Google APIs ToS §2(d)). Confirm that this free account has a different "
    "legitimate owner or purpose from your other accounts (e.g. personal vs work)."
)


class AccountError(Exception):
    def __init__(self, status: int, message: str, code: str):
        super().__init__(message)
        self.status, self.message, self.code = status, message, code


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60] or "account"


def active_accounts(session: Session):
    return select(Account).where(Account.deleted_at.is_(None))


def _check_unique(session: Session, cipher: CredentialCipher, provider: ProviderKind, fingerprint: str,
                  quota_scope: str, exclude_id: int | None = None) -> None:
    q = active_accounts(session).where(Account.provider == provider)
    if exclude_id:
        q = q.where(Account.id != exclude_id)
    for other in session.scalars(q):
        if other.key_fingerprint == fingerprint:
            raise AccountError(409, f"This API key is already registered in account '{other.display_name}'.", "duplicate_key")
        if quota_scope != "unknown" and other.quota_scope == quota_scope:
            raise AccountError(
                409,
                f"Account '{other.display_name}' already uses the same quota ({quota_scope}). Two keys from the same "
                "project share limits: they are never registered as independent quotas.",
                "same_quota_scope",
            )


def create_account(session: Session, cipher: CredentialCipher, *, provider: ProviderKind, display_name: str,
                   api_key: str, project_id: str | None, tier: Tier | None, legitimacy_ack: bool,
                   legitimacy_reason: str | None, slug: str | None = None, enabled: bool = True) -> Account:
    adapter = get_adapter(provider)
    project_id = adapter.normalize_project_id(project_id)
    if err := adapter.validate_project_id(project_id):
        raise AccountError(422, err, "invalid_project_id")
    if provider == ProviderKind.gemini and tier is None:
        raise AccountError(422, "Choose the tier of the Gemini project: free or paid.", "tier_required")
    if provider != ProviderKind.gemini:
        tier = Tier.paid  # Claude and OpenAI API keys are always billed per token: there is no free tier to protect
    if tier == Tier.free and provider == ProviderKind.gemini:
        if not legitimacy_ack or not (legitimacy_reason or "").strip():
            raise AccountError(422, "Free Gemini accounts require accepting the legal notice and stating the "
                                    "account's legitimate owner or purpose.", "legitimacy_ack_required")
    api_key = api_key.strip()
    if len(api_key) < 8:
        raise AccountError(422, "API key is too short.", "invalid_key")
    fingerprint = cipher.fingerprint(api_key)
    scope = adapter.quota_scope(project_id, fingerprint)
    _check_unique(session, cipher, provider, fingerprint, scope)

    slug = slugify(slug or display_name)
    if session.scalar(select(Account).where(Account.slug == slug)):
        raise AccountError(409, f"An account with slug '{slug}' already exists.", "duplicate_slug")

    acc = Account(
        provider=provider, display_name=display_name.strip(), slug=slug,
        encrypted_key=cipher.encrypt(api_key), key_last4=last4(api_key), key_fingerprint=fingerprint,
        project_id=project_id, quota_scope=scope, tier=tier,
        legitimacy_ack=bool(legitimacy_ack), legitimacy_ack_at=utcnow() if legitimacy_ack else None,
        legitimacy_ack_version=LEGAL_NOTICE_VERSION if legitimacy_ack else None,
        legitimacy_ack_reason=(legitimacy_reason or "").strip()[:300] or None,
        enabled=enabled, status=AccountStatus.available if enabled else AccountStatus.disabled,
        notification_prefs={},
    )
    session.add(acc)
    session.flush()
    return acc


def update_account(session: Session, cipher: CredentialCipher, acc: Account, **changes) -> Account:
    adapter = get_adapter(acc.provider)
    if "display_name" in changes and changes["display_name"]:
        old, acc.display_name = acc.display_name, changes["display_name"].strip()
        for alias in acc.aliases:  # model names follow the account: "<account> - <model>"
            part = model_names.model_part(old, alias.display_name) or model_names.pretty(alias.upstream_model)
            alias.display_name = model_names.compose(acc.display_name, part)[:120]
    new_key = changes.get("api_key")
    new_project = changes.get("project_id", acc.project_id)
    if "project_id" in changes:
        new_project = adapter.normalize_project_id(new_project)
        if err := adapter.validate_project_id(new_project):
            raise AccountError(422, err, "invalid_project_id")
    fingerprint = cipher.fingerprint(new_key.strip()) if new_key else acc.key_fingerprint
    scope = adapter.quota_scope(new_project, fingerprint)
    _check_unique(session, cipher, acc.provider, fingerprint, scope, exclude_id=acc.id)
    if new_key:
        new_key = new_key.strip()
        acc.encrypted_key, acc.key_last4, acc.key_fingerprint = cipher.encrypt(new_key), last4(new_key), fingerprint
        if acc.status == AccountStatus.auth_failed:
            acc.status, acc.last_error, acc.last_error_class = AccountStatus.available, None, None
    acc.project_id, acc.quota_scope = new_project, scope
    if "tier" in changes and changes["tier"] and acc.provider == ProviderKind.gemini:
        acc.tier = Tier(changes["tier"])
    if acc.tier == Tier.free and acc.provider == ProviderKind.gemini:
        if changes.get("legitimacy_ack"):
            acc.legitimacy_ack, acc.legitimacy_ack_at = True, utcnow()
            acc.legitimacy_ack_version = LEGAL_NOTICE_VERSION
            acc.legitimacy_ack_reason = (changes.get("legitimacy_reason") or acc.legitimacy_ack_reason or "")[:300] or None
        if not acc.legitimacy_ack or not acc.legitimacy_ack_reason:
            raise AccountError(422, "Free Gemini accounts require accepting the legal notice.", "legitimacy_ack_required")
    if "enabled" in changes and changes["enabled"] is not None:
        acc.enabled = bool(changes["enabled"])
        if not acc.enabled:
            acc.status = AccountStatus.disabled
        elif acc.status == AccountStatus.disabled:
            acc.status = AccountStatus.available
    if "notification_prefs" in changes and changes["notification_prefs"] is not None:
        acc.notification_prefs = changes["notification_prefs"]
    session.flush()
    return acc


def delete_account(session: Session, acc: Account) -> None:
    """Soft delete: disables the account and its aliases, keeps usage history."""
    acc.deleted_at = utcnow()
    acc.enabled = False
    acc.status = AccountStatus.disabled
    for alias in session.scalars(select(ModelAlias).where(ModelAlias.account_id == acc.id)):
        alias.enabled = False
    session.flush()
