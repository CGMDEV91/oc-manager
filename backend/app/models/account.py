from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Enum, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.provider import AccountStatus, ProviderKind, Tier
from app.utils import utcnow


class Account(Base):
    __tablename__ = "accounts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    provider: Mapped[ProviderKind] = mapped_column(Enum(ProviderKind, native_enum=False), index=True)
    display_name: Mapped[str] = mapped_column(String(120))
    slug: Mapped[str] = mapped_column(String(64), unique=True, index=True)

    encrypted_key: Mapped[str] = mapped_column(Text)
    key_last4: Mapped[str] = mapped_column(String(4))
    key_fingerprint: Mapped[str] = mapped_column(String(64), index=True)

    project_id: Mapped[str | None] = mapped_column(String(64), index=True)
    # project:<id> | org:<id> | unknown — the real scope the provider enforces quota on.
    quota_scope: Mapped[str] = mapped_column(String(100), index=True)
    tier: Mapped[Tier] = mapped_column(Enum(Tier, native_enum=False))

    legitimacy_ack: Mapped[bool] = mapped_column(Boolean, default=False)
    legitimacy_ack_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    legitimacy_ack_version: Mapped[str | None] = mapped_column(String(32))
    legitimacy_ack_reason: Mapped[str | None] = mapped_column(String(300))

    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    status: Mapped[AccountStatus] = mapped_column(Enum(AccountStatus, native_enum=False), default=AccountStatus.available)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(String(500))
    last_error_class: Mapped[str | None] = mapped_column(String(40))
    recovery_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    recovery_estimated: Mapped[bool] = mapped_column(Boolean, default=False)
    notification_prefs: Mapped[dict] = mapped_column(JSON, default=dict)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # soft delete keeps history

    aliases: Mapped[list["ModelAlias"]] = relationship(back_populates="account")  # noqa: F821
