from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.utils import utcnow


class StoreItem(Base):
    """Cached entry of a public catalogue. Can always be downloaded again, so it is not part of backups."""
    __tablename__ = "store_items"

    name: Mapped[str] = mapped_column(String(200), primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    version: Mapped[str] = mapped_column(String(100))
    trust: Mapped[int] = mapped_column(Integer)             # 2 official, 1 domain verified, 0 community
    runs: Mapped[str] = mapped_column(String(10))           # local | remote | "" (cannot be installed)
    needs_key: Mapped[bool] = mapped_column(Boolean)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    data: Mapped[dict] = mapped_column(JSON)                # the registry's `server` object


class StoreInstall(Base):
    """What was installed from a catalogue: the manifest the generated configs are built from. No secrets."""
    __tablename__ = "store_installs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    key: Mapped[str] = mapped_column(String(64), unique=True)  # the server's name inside OpenCode and Claude Code
    title: Mapped[str] = mapped_column(String(200))
    version: Mapped[str] = mapped_column(String(100))
    spec: Mapped[dict] = mapped_column(JSON)
    targets: Mapped[list] = mapped_column(JSON)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    risk: Mapped[str] = mapped_column(String(10))
    installed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
