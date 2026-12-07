"""Records request metadata (never prompts — rule 8)."""
import logging
from dataclasses import dataclass

from app.database import session_scope
from app.logging_setup import log
from app.models import UsageEvent

logger = logging.getLogger("ocm.usage")


@dataclass
class UsageRecord:
    account_id: int
    alias_id: str
    upstream_model: str
    stream: bool
    http_status: int
    latency_ms: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    reasoning_tokens: int = 0
    cached_tokens: int = 0
    tool_calls: int = 0
    error_class: str | None = None
    quota_info: dict | None = None
    estimated: bool = False
    client_disconnected: bool = False
    served_from_state: bool = False
    client: str | None = None


def usage_from_openai(usage: dict | None) -> dict:
    if not usage:
        return {}
    return {
        "input_tokens": int(usage.get("prompt_tokens") or 0),
        "output_tokens": int(usage.get("completion_tokens") or 0),
        "reasoning_tokens": int((usage.get("completion_tokens_details") or {}).get("reasoning_tokens") or 0),
        "cached_tokens": int((usage.get("prompt_tokens_details") or {}).get("cached_tokens") or 0),
    }


def record(rec: UsageRecord) -> None:
    with session_scope() as s:
        s.add(UsageEvent(
            account_id=rec.account_id, alias_id=rec.alias_id, upstream_model=rec.upstream_model, stream=rec.stream,
            input_tokens=rec.input_tokens, output_tokens=rec.output_tokens, reasoning_tokens=rec.reasoning_tokens,
            cached_tokens=rec.cached_tokens, tool_calls=rec.tool_calls, latency_ms=rec.latency_ms,
            http_status=rec.http_status, error_class=rec.error_class, quota_info_json=rec.quota_info,
            estimated=rec.estimated, client_disconnected=rec.client_disconnected, served_from_state=rec.served_from_state,
            client=rec.client,
        ))
    log(logger, logging.INFO, "usage", alias=rec.alias_id, account_id=rec.account_id, model=rec.upstream_model,
        status=rec.http_status, error_class=rec.error_class, input=rec.input_tokens, output=rec.output_tokens,
        tool_calls=rec.tool_calls, ms=rec.latency_ms, estimated=rec.estimated, disconnected=rec.client_disconnected,
        from_state=rec.served_from_state, client=rec.client)
