from datetime import datetime

from sqlalchemy import Boolean, DateTime, Enum, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.provider import QuotaDimension, QuotaSource
from app.utils import utcnow


class QuotaState(Base):
    """Account quota per (account, model, dimension). Distinct from model context limits (rule 6)."""
    __tablename__ = "quota_states"
    __table_args__ = (UniqueConstraint("account_id", "model", "dimension"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), index=True)
    model: Mapped[str] = mapped_column(String(120))
    dimension: Mapped[QuotaDimension] = mapped_column(Enum(QuotaDimension, native_enum=False))
    # Limits are never invented (rule 5): either reported by the provider (e.g. quotaValue in a 429)
    # or configured by hand. The configured one wins when both exist.
    provider_limit: Mapped[int | None] = mapped_column(Integer)
    configured_limit: Mapped[int | None] = mapped_column(Integer)
    # Consumption in the current window, always a local estimate computed from UsageEvent.
    used: Mapped[int] = mapped_column(Integer, default=0)
    window_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Source of the effective limit: provider | configured | local_estimate (= no known limit).
    source: Mapped[QuotaSource] = mapped_column(Enum(QuotaSource, native_enum=False))
    limits_url: Mapped[str | None] = mapped_column(String(300))
    resets_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Gemini limits are per project AND per model (quotaId ...PerProjectPerModel): blocks live here (ADR-012).
    blocked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    blocked_estimated: Mapped[bool] = mapped_column(Boolean, default=False)
    last_error_class: Mapped[str | None] = mapped_column(String(40))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    @property
    def effective_limit(self) -> int | None:
        return self.configured_limit if self.configured_limit is not None else self.provider_limit

    def refresh_source(self) -> None:
        if self.configured_limit is not None:
            self.source = QuotaSource.configured
        elif self.provider_limit is not None:
            self.source = QuotaSource.provider
        else:
            self.source = QuotaSource.local_estimate
