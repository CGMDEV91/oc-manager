from datetime import timedelta

from app.database import session_scope
from app.models import Notification, NotificationKind, Severity, UsageEvent
from app.services import retention
from app.tests.conftest import ADMIN, KEY_PERSONAL, make_account
from app.utils import utcnow


def _seed(acc_id, age_days):
    ts = utcnow() - timedelta(days=age_days)
    with session_scope() as s:
        if age_days < 20:
            s.query(Notification).filter(Notification.title != "t").delete()   # the "account added" one
        s.add(Notification(kind=NotificationKind.recovered, severity=Severity.info, title="t", message="m", ts=ts))
        s.add(UsageEvent(account_id=acc_id, alias_id="a", upstream_model="m", http_status=429, error_class="rate_limit", ts=ts))
        s.add(UsageEvent(account_id=acc_id, alias_id="a", upstream_model="m", http_status=200, ts=ts))


def _counts():
    with session_scope() as s:
        return (s.query(Notification).count(), s.query(UsageEvent).filter(UsageEvent.error_class.is_not(None)).count(),
                s.query(UsageEvent).count())


def test_default_keeps_seven_days(client):
    acc = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    assert client.get("/api/settings", headers=ADMIN).json()["log_retention"] == "7d"
    _seed(acc["id"], 2)
    _seed(acc["id"], 10)
    with session_scope() as s:
        assert retention.prune(s) == {"notifications": 1, "errors": 1}
    # The recent entries stay, and successful requests (usage data) always stay.
    assert _counts() == (1, 1, 3)


def test_thirty_days_and_session(client):
    acc = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    assert client.put("/api/settings", json={"log_retention": "30d"}, headers=ADMIN).json()["log_retention"] == "30d"
    _seed(acc["id"], 10)
    _seed(acc["id"], 40)
    with session_scope() as s:
        retention.prune(s)
    assert _counts() == (1, 1, 3)
    client.put("/api/settings", json={"log_retention": "session"}, headers=ADMIN)
    with session_scope() as s:
        assert retention.prune(s) == {"notifications": 0, "errors": 0}   # only when the app starts
        retention.prune(s, at_start=True)
    assert _counts() == (0, 0, 2)


def test_unknown_mode_is_rejected(client):
    assert client.put("/api/settings", json={"log_retention": "forever"}, headers=ADMIN).status_code == 422
