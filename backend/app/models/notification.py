import enum
from datetime import datetime

from sqlalchemy import JSON, DateTime, Enum, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.utils import utcnow


class NotificationKind(str, enum.Enum):
    quota_threshold = "quota_threshold"          # 80 % / 95 % of a KNOWN limit
    quota_exhausted = "quota_exhausted"          # daily / monthly / exhausted reported by the provider
    rate_limited = "rate_limited"                # per-minute limit hit
    recovered = "recovered"                      # a limit block expired
    auth_failed = "auth_failed"
    provider_error = "provider_error"
    account_created = "account_created"
    model_created = "model_created"              # new alias in OpenCode
    upstream_model_discovered = "upstream_model_discovered"  # provider lists a model it did not list before


class Severity(str, enum.Enum):
    info = "info"
    warning = "warning"
    error = "error"


class Notification(Base):
    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    kind: Mapped[NotificationKind] = mapped_column(Enum(NotificationKind, native_enum=False), index=True)
    severity: Mapped[Severity] = mapped_column(Enum(Severity, native_enum=False))
    account_id: Mapped[int | None] = mapped_column(ForeignKey("accounts.id"), index=True)
    alias_id: Mapped[str | None] = mapped_column(String(80))
    title: Mapped[str] = mapped_column(String(200))
    message: Mapped[str] = mapped_column(String(1000))
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    # Prevents repeats (e.g. one 80 % warning per account/model/dimension/window).
    dedup_key: Mapped[str | None] = mapped_column(String(200), unique=True)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
