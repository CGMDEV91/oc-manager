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
from app.services import autoswitch_score, live_quota, model_registry, quota_manager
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
LOW_HEADROOM = 0.10
OFF_MESSAGE = ("OpenCode Harbor Autoswitch is turned off. Turn it on in the OpenCode Harbor dashboard (Settings > Free accounts), "
               "or choose a model of one account.")
NONE_MESSAGE = ("OpenCode Harbor Autoswitch has no free account that can answer: add free accounts with models in the "
                "dashboard, or wait for a limit to reset.")


def pool(session, needs_tools: bool, has_images: bool, tried_accounts: set[int], tried_scopes: set[str],
         order: list[int] | None = None, excluded: list[int] | None = None, smart: bool = False) -> list:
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
        if live_quota.exhausted_until(acc.id, alias.upstream_model):   # the provider said nothing is left until its reset
            continue
        left = live_quota.headroom(acc.id, alias.upstream_model)
        low = 1 if left is not None and left < LOW_HEADROOM else 0   # under 10% left: tried after the others
        ranked.append((low, rank.get(acc.id, len(rank)), acc.id, alias.id, alias))
    if smart and ranked:   # best score first; little quota left still goes last
        score = autoswitch_score.scores(session, [r[4] for r in ranked])
        ranked.sort(key=lambda r: (r[0], -score[r[3]]["score"], r[1], r[2], r[3]))
    else:
        ranked.sort(key=lambda r: r[:4])
    return [r[4] for r in ranked]


def with_note(body: dict, anthropic: bool, label: str) -> dict:
    """The request with one system line telling the new model it takes over a conversation another model started."""
    note = (f"Note: you are {label}, taking over this conversation from another model. Keep the same task, conventions and "
            "tool-call format the conversation already uses.")
    if anthropic:
        system = body.get("system")
        if isinstance(system, list):
            return {**body, "system": [*system, {"type": "text", "text": note}]}
        return {**body, "system": f"{system}\n\n{note}" if system else note}
    messages = list(body.get("messages") or [])
    if messages and isinstance(messages[0], dict) and messages[0].get("role") == "system" and isinstance(messages[0].get("content"), str):
        messages[0] = {**messages[0], "content": f"{messages[0]['content']}\n\n{note}"}
    else:
        messages.insert(0, {"role": "system", "content": note})
    return {**body, "messages": messages}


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
                               lambda: openai_error(503, NONE_MESSAGE, "api_error", "no_free_account"), client, False)

    async def messages(self, body: dict, app: str | None = None):
        """Anthropic Messages (Claude Code): translated for whichever provider answers."""
        if not self.settings.auto_switch_free:
            return anthropic_error(403, OFF_MESSAGE, "permission_error", "autoswitch_disabled")
        return await self._run(body, bool(body.get("tools")), _anthropic_images(body),
                               lambda provider, b: self.bridge.handle(provider, b, app),
                               lambda: anthropic_error(503, NONE_MESSAGE, "api_error"), app, True)

    async def _run(self, body: dict, needs_tools: bool, has_images: bool, run, nothing, client: str | None = None,
                   anthropic: bool = False):
        tried_accounts: set[int] = set()
        tried_scopes: set[str] = set()
        resp = None
        key = autoswitch_score.conversation_key(body, client) if self.settings.autoswitch_smart else None
        before = autoswitch_score.stuck_to(key)
        for attempt in range(MAX_TRIES):
            with session_scope() as s:
                found = pool(s, needs_tools, has_images, tried_accounts, tried_scopes, self.settings.autoswitch_order,
                             self.settings.autoswitch_excluded, self.settings.autoswitch_smart)
                if not found:
                    break
                # The conversation stays on the model that answered it last, while that one can still answer.
                nxt = next((a for a in found if a.alias_id == before), found[0])
                alias_id, provider = nxt.alias_id, nxt.account.provider.value
                label, acc_id, scope = f"{nxt.account.display_name} / {nxt.display_name}", nxt.account_id, nxt.account.quota_scope
            tried_accounts.add(acc_id)
            tried_scopes.add(scope)
            sent = {**body, "model": alias_id}
            moved = attempt > 0 or (before is not None and before != alias_id)
            if moved and self.settings.autoswitch_note:
                sent = with_note(sent, anthropic, label)
            resp = await run(provider, sent)
            if resp.status_code == 200:
                resp.headers["x-och-routed-via"] = _header_text(label)
                autoswitch_score.stick(key, alias_id)
                autoswitch_score.routed(label, alias_id, client)
                return resp
            log(logger, logging.INFO, "autoswitch_next", account_id=acc_id, status=resp.status_code)
            if not getattr(resp, "ocm_retry", False):
                return resp
        return resp if resp is not None else nothing()
