from datetime import datetime

from sqlalchemy import DateTime, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.utils import utcnow


class ExternalUsage(Base):
    """Tokens of models that do not go through this proxy: the user's own Claude Code on their subscription (Office
    plugin of Claude Code) and OpenCode's own providers (Office plugin of OpenCode). One row per report with what is
    new since the previous one of that session."""
    __tablename__ = "external_usage"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    client: Mapped[str] = mapped_column(String(20), default="claude-code")   # claude-code | codex | opencode
    provider: Mapped[str] = mapped_column(String(64), default="claude-subscription")
    session: Mapped[str] = mapped_column(String(100), index=True)
    model: Mapped[str] = mapped_column(String(120))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cached_tokens: Mapped[int] = mapped_column(Integer, default=0)
