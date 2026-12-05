from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.utils import utcnow


class StoreInstall(Base):
    """What was installed from a catalogue: the manifest the generated configs are built from. No secrets."""
    __tablename__ = "store_installs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    kind: Mapped[str] = mapped_column(String(10), default="mcp", server_default="mcp")   # mcp | skill | agent
    key: Mapped[str] = mapped_column(String(64), unique=True)  # the server's name inside OpenCode and Claude Code
    title: Mapped[str] = mapped_column(String(200))
    version: Mapped[str] = mapped_column(String(100))
    spec: Mapped[dict] = mapped_column(JSON)
    targets: Mapped[list] = mapped_column(JSON)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    risk: Mapped[str] = mapped_column(String(10))
    installed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
