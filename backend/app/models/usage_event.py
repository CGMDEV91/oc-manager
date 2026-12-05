from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.utils import utcnow


class UsageEvent(Base):
    """Request metadata only — prompts and completions are never stored (rule 8)."""
    __tablename__ = "usage_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), index=True)
    alias_id: Mapped[str] = mapped_column(String(80), index=True)
    upstream_model: Mapped[str] = mapped_column(String(120))
    stream: Mapped[bool] = mapped_column(Boolean, default=False)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    reasoning_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cached_tokens: Mapped[int] = mapped_column(Integer, default=0)
    tool_calls: Mapped[int] = mapped_column(Integer, default=0)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    http_status: Mapped[int] = mapped_column(Integer)
    error_class: Mapped[str | None] = mapped_column(String(40), index=True)
    quota_info_json: Mapped[dict | None] = mapped_column(JSON)
    estimated: Mapped[bool] = mapped_column(Boolean, default=False)
    client_disconnected: Mapped[bool] = mapped_column(Boolean, default=False)
    served_from_state: Mapped[bool] = mapped_column(Boolean, default=False)  # rejected locally, not sent upstream
    client: Mapped[str | None] = mapped_column(String(20))  # opencode | claude-code | other (services/clients.py)
