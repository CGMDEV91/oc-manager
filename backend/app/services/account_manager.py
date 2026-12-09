"""Account lifecycle and the quota-scope rules (rule 2)."""
import re
import unicodedata

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models import Account, ModelAlias, Notification, QuotaState, UsageEvent
from app.models.provider import AccountStatus, ProviderKind, Tier
from app.providers.compat import CATALOG
from app.providers.registry import get_adapter
from app.security.crypto import CredentialCipher, last4
from app.services import model_names
from app.utils import utcnow

LEGAL_NOTICE_VERSION = "gemini-free-2026-12-03-en"
LEGAL_NOTICE_TEXT = (
    "Google enforces Gemini rate limits per Google Cloud project, not per API key. It is not confirmed that "
    "Google allows one person to chain several free projects to add up quota, and its terms forbid attempting "
    "to circumvent API limits (Google APIs ToS §2(d)). Confirm that this free account has a different "
    "legitimate owner or purpose from your other accounts (e.g. personal vs work)."
)
OPENROUTER_NOTICE_VERSION = "openrouter-free-2026-12-04-en"
OPENROUTER_NOTICE_TEXT = (
    "OpenRouter counts free-model limits per user: \u201cMaking additional accounts or API keys will not affect your "
    "rate limits\u201d. Its terms forbid creating multiple accounts as a single user to bypass use limits (Terms, "
    "section 7). Confirm that this account has a different legitimate owner or purpose from your other OpenRouter "
    "accounts (e.g. personal vs work)."
)
COMPAT_NOTICE_VERSION = "compat-free-2026-12-09-en"


def compat_notice(name: str, terms_url: str) -> str:
    return (f"{name} gives a free tier for your own use, and its terms apply to this account ({terms_url}). We cannot tell "
            "whether two keys share one quota, so each is treated as its own account. Confirm that this account has "
            "its own legitimate owner or purpose, different from your other accounts: do not open accounts to get "
            "around a limit.")


# Providers whose accounts have a free tier, with the notice a free account must accept.
FREE_TIER_NOTICES = {ProviderKind.gemini: (LEGAL_NOTICE_VERSION, LEGAL_NOTICE_TEXT),
                     ProviderKind.openrouter: (OPENROUTER_NOTICE_VERSION, OPENROUTER_NOTICE_TEXT),
                     **{ProviderKind(e.id): (COMPAT_NOTICE_VERSION, compat_notice(e.name, e.terms_url)) for e in CATALOG.values()}}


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
    has_free_tier = provider in FREE_TIER_NOTICES
    if has_free_tier and tier is None:
        raise AccountError(422, "Choose the tier of the account: free or paid.", "tier_required")
    if not has_free_tier:
        tier = Tier.paid  # Claude and OpenAI API keys are always billed per token: there is no free tier to protect
    if tier == Tier.free and has_free_tier:
        if not legitimacy_ack or not (legitimacy_reason or "").strip():
            raise AccountError(422, "Free accounts require accepting the notice and stating the account's "
                                    "legitimate owner or purpose.", "legitimacy_ack_required")
    notice_version = FREE_TIER_NOTICES.get(provider, (None, None))[0]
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
        legitimacy_ack_version=notice_version if legitimacy_ack else None,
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
    if "tier" in changes and changes["tier"] and acc.provider in FREE_TIER_NOTICES:
        acc.tier = Tier(changes["tier"])
    if acc.tier == Tier.free and acc.provider in FREE_TIER_NOTICES:
        if changes.get("legitimacy_ack"):
            acc.legitimacy_ack, acc.legitimacy_ack_at = True, utcnow()
            acc.legitimacy_ack_version = FREE_TIER_NOTICES[acc.provider][0]
            acc.legitimacy_ack_reason = (changes.get("legitimacy_reason") or acc.legitimacy_ack_reason or "")[:300] or None
        if not acc.legitimacy_ack or not acc.legitimacy_ack_reason:
            raise AccountError(422, "Free accounts require accepting the notice.", "legitimacy_ack_required")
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


def purge_alias(session: Session, alias: ModelAlias) -> None:
    """Removes a model and everything recorded about it: usage, errors, limits and notifications."""
    session.execute(delete(UsageEvent).where(UsageEvent.alias_id == alias.alias_id))
    session.execute(delete(Notification).where(Notification.alias_id == alias.alias_id))
    others = session.scalar(select(ModelAlias.id).where(ModelAlias.account_id == alias.account_id,
                                                        ModelAlias.upstream_model == alias.upstream_model,
                                                        ModelAlias.id != alias.id))
    if not others:  # limits are per account and upstream model
        session.execute(delete(QuotaState).where(QuotaState.account_id == alias.account_id,
                                                 QuotaState.model == alias.upstream_model))
    session.delete(alias)
    session.flush()


def delete_account(session: Session, acc: Account) -> None:
    """Removes the account, its models and everything recorded about them. It cannot be undone."""
    for model in (UsageEvent, Notification, QuotaState, ModelAlias):
        session.execute(delete(model).where(model.account_id == acc.id))
    session.delete(acc)
    session.flush()
