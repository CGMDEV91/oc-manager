"""OpenCode Harbor Autoswitch: one virtual model that answers with the person's FREE accounts, one after another.

It is a model of its own (`och-autoswitch`), shown in OpenCode and usable from Claude Code. The models of each account
never move by themselves: choosing one of those always uses that account. Autoswitch works only while the person has
it turned on in the dashboard; off, it answers with an error that says so. It never uses a paid account.

It takes the free accounts in the order the person set in Settings (oldest first by default) and stays on the first one that can answer, so a
conversation does not change model at every turn; when that account is limited, rejected or down, the same request goes
to the next one, across providers, until one answers or none is left. A reply already streaming is never moved.
"""
import logging

from app.config import Settings
from app.database import session_scope
from app.models.provider import AccountStatus, Tier
from app.services import model_registry, quota_manager
from app.services.errors import openai_error
from app.services.passthrough import PassThrough, anthropic_error
from app.services.anthropic_bridge import Bridge
from app.services.proxy import Proxy, _header_text, _has_images
from app.logging_setup import log

logger = logging.getLogger(__name__)

AUTOSWITCH_ID = "och-autoswitch"
AUTOSWITCH_IDS = (AUTOSWITCH_ID, "ocm-autoswitch")   # the second was its ID before 0.15.0: shortcuts made then keep working
AUTOSWITCH_NAME = "OpenCode Harbor Autoswitch"
MAX_TRIES = 6
OFF_MESSAGE = ("OpenCode Harbor Autoswitch is turned off. Turn it on in the OpenCode Harbor dashboard (Settings > Free accounts), "
               "or choose a model of one account.")
NONE_MESSAGE = ("OpenCode Harbor Autoswitch has no free account that can answer: add free accounts with models in the "
                "dashboard, or wait for a limit to reset.")


def pool(session, needs_tools: bool, has_images: bool, tried_accounts: set[int], tried_scopes: set[str],
         order: list[int] | None = None, excluded: list[int] | None = None) -> list:
    """The free models that can answer now, in the order they are tried. Paid accounts are never in it."""
    rank = {acc_id: i for i, acc_id in enumerate(order or [])}
    ranked = []
    for alias in model_registry.enabled_aliases(session):
        acc = alias.account
        if acc.tier != Tier.free or acc.id in tried_accounts or acc.quota_scope in tried_scopes or acc.quota_scope == "unknown":
            continue
        if acc.id in (excluded or []):
            continue
        if acc.status in (AccountStatus.auth_failed, AccountStatus.disabled):
            continue
        if (needs_tools and not alias.cap_tools) or (has_images and not alias.cap_vision):
            continue
        if quota_manager.active_block(session, acc.id, alias.upstream_model):
            continue
        ranked.append((rank.get(acc.id, len(rank)), acc.id, alias.id, alias))
    ranked.sort(key=lambda r: r[:3])
    return [r[3] for r in ranked]


def _anthropic_images(body: dict) -> bool:
    return any(isinstance(m.get("content"), list) and any(isinstance(b, dict) and b.get("type") == "image" for b in m["content"])
               for m in body.get("messages") or [])


class AutoSwitch:
    def __init__(self, settings: Settings, proxy: Proxy, passthrough: PassThrough, bridge: Bridge):
        self.settings, self.proxy, self.passthrough, self.bridge = settings, proxy, passthrough, bridge

    async def chat(self, body: dict, client: str | None = None):
        """OpenAI Chat Completions (OpenCode)."""
        if not self.settings.auto_switch_free:
            return openai_error(403, OFF_MESSAGE, "permission_error", "autoswitch_disabled")

        def run(provider: str, b: dict):
            if provider == "gemini":
                return self.proxy._chat_once(b, client)
            return self.passthrough._handle_once(provider, "chat", b, {}, client)
        return await self._run(body, bool(body.get("tools")), _has_images(body.get("messages")), run,
                               lambda: openai_error(503, NONE_MESSAGE, "api_error", "no_free_account"))

    async def messages(self, body: dict, app: str | None = None):
        """Anthropic Messages (Claude Code): translated for whichever provider answers."""
        if not self.settings.auto_switch_free:
            return anthropic_error(403, OFF_MESSAGE, "permission_error", "autoswitch_disabled")
        return await self._run(body, bool(body.get("tools")), _anthropic_images(body),
                               lambda provider, b: self.bridge.handle(provider, b, app),
                               lambda: anthropic_error(503, NONE_MESSAGE, "api_error"))

    async def _run(self, body: dict, needs_tools: bool, has_images: bool, run, nothing):
        tried_accounts: set[int] = set()
        tried_scopes: set[str] = set()
        resp = None
        for _ in range(MAX_TRIES):
            with session_scope() as s:
                found = pool(s, needs_tools, has_images, tried_accounts, tried_scopes, self.settings.autoswitch_order,
                             self.settings.autoswitch_excluded)
                if not found:
                    break
                nxt = found[0]
                alias_id, provider = nxt.alias_id, nxt.account.provider.value
                label, acc_id, scope = f"{nxt.account.display_name} / {nxt.display_name}", nxt.account_id, nxt.account.quota_scope
            tried_accounts.add(acc_id)
            tried_scopes.add(scope)
            resp = await run(provider, {**body, "model": alias_id})
            if resp.status_code == 200:
                resp.headers["x-och-routed-via"] = _header_text(label)
                return resp
            log(logger, logging.INFO, "autoswitch_next", account_id=acc_id, status=resp.status_code)
            if not getattr(resp, "ocm_retry", False):
                return resp
        return resp if resp is not None else nothing()
