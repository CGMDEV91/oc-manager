from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, false
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.utils import utcnow


class DashboardUser(Base):
    __tablename__ = "dashboard_users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True)
    password_hash: Mapped[str] = mapped_column(String(200))  # argon2id
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DashboardSession(Base):
    __tablename__ = "dashboard_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)  # the token itself is never stored
    user_id: Mapped[int] = mapped_column(ForeignKey("dashboard_users.id"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    remote: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # opened through remote access
