from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine

from app.database import Base
from app.main import run_migrations


def test_migrations_match_models(tmp_path):
    url = f"sqlite:///{tmp_path}/m.db"
    run_migrations(url)
    with create_engine(url).connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn, opts={"render_as_batch": True}), Base.metadata)
    assert diff == []
