from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String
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
    # Also loaded on its own, everywhere. False: only through the bundles it is in.
    general: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")
    installed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Bundle(Base):
    """A group of installed agents and skills, loaded everywhere (global) or only in chosen projects."""
    __tablename__ = "bundles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    description: Mapped[str] = mapped_column(String(500), default="")
    scope: Mapped[str] = mapped_column(String(10), default="global")   # global | projects
    targets: Mapped[list] = mapped_column(JSON, default=list)          # opencode, claude-code
    items: Mapped[list] = mapped_column(JSON, default=list)            # store_installs ids (agents and skills)
    installed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BundleProject(Base):
    """A project folder a bundle is written into, and exactly what was written there (path -> sha256)."""
    __tablename__ = "bundle_projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    bundle_id: Mapped[int] = mapped_column(ForeignKey("bundles.id"), index=True)
    path: Mapped[str] = mapped_column(String(500))                    # relative to the projects folder
    status: Mapped[str] = mapped_column(String(10), default="ok")     # ok | missing | conflict
    problems: Mapped[list] = mapped_column(JSON, default=list)
    written: Mapped[dict] = mapped_column(JSON, default=dict)
