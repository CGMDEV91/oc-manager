from fastapi import APIRouter
from sqlalchemy import text

from app.database import session_scope

router = APIRouter(tags=["health"])


@router.get("/health")
def health():
    with session_scope() as s:
        s.execute(text("SELECT 1"))
    return {"status": "ok"}
