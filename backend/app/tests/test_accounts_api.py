from app.tests.conftest import ADMIN, KEY_PAID, KEY_PERSONAL, KEY_WORK, make_account, make_alias


def test_admin_token_required(client):
    assert client.get("/api/accounts").status_code == 401


def test_create_account_hides_key_and_sets_scope(client):
    acc = make_account(client, "Personal", KEY_PERSONAL, "personal-proj-1")
    assert acc["key_hint"] == "...0001"
    assert acc["quota_scope"] == "project:personal-proj-1"
    assert acc["tier"] == "free" and acc["legitimacy_ack"] and acc["legitimacy_ack_at"]
    assert "api_key" not in acc and "encrypted_key" not in acc


def test_gemini_requires_project_id(client):
    r = client.post("/api/accounts", headers=ADMIN, json={"display_name": "X", "api_key": KEY_PERSONAL, "tier": "paid"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_project_id"
    r = client.post("/api/accounts", headers=ADMIN, json={"display_name": "X", "api_key": KEY_PERSONAL, "tier": "paid",
                                                          "project_id": "Bad Project!"})
    assert r.status_code == 422


def test_free_gemini_requires_legitimacy_ack(client):
    r = client.post("/api/accounts", headers=ADMIN, json={"display_name": "X", "api_key": KEY_PERSONAL, "tier": "free",
                                                          "project_id": "proj-abcdef"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "legitimacy_ack_required"
    # paid does not need it
    make_account(client, "Paid", KEY_PAID, "paid-proj-9", tier="paid")


def test_same_project_is_rejected_as_same_quota(client):
    make_account(client, "Personal", KEY_PERSONAL, "shared-proj-1")
    r = client.post("/api/accounts", headers=ADMIN, json={
        "display_name": "Otra clave", "api_key": KEY_WORK, "project_id": "shared-proj-1", "tier": "free",
        "legitimacy_ack": True, "legitimacy_reason": "x"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "same_quota_scope"
    # and editing another account onto the same project is rejected too
    other = make_account(client, "Work", KEY_WORK, "work-proj-2")
    r = client.patch(f"/api/accounts/{other['id']}", headers=ADMIN, json={"project_id": "shared-proj-1"})
    assert r.status_code == 409


def test_duplicate_key_rejected(client):
    make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    r = client.post("/api/accounts", headers=ADMIN, json={"display_name": "Dup", "api_key": KEY_PERSONAL,
                                                          "project_id": "proj-two-2", "tier": "paid"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "duplicate_key"


def test_delete_removes_the_account_its_models_and_their_data(client, settings):
    from app.database import session_scope
    from app.models import Notification, QuotaState, UsageEvent
    acc = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    make_alias(client, acc["id"], "gemini-flash-personal")
    with session_scope() as s:
        s.add(UsageEvent(account_id=acc["id"], alias_id="gemini-flash-personal", upstream_model="gemini-3.5-flash-lite", http_status=200))
    r = client.delete(f"/api/accounts/{acc['id']}", headers=ADMIN)
    assert r.json()["deleted"] and r.json()["opencode_sync"]["ok"]
    assert client.get("/api/aliases", headers=ADMIN).json() == []
    assert client.get("/api/accounts?include_deleted=true", headers=ADMIN).json() == []
    with session_scope() as s:
        assert all(s.query(m).filter(m.account_id == acc["id"]).count() == 0 for m in (UsageEvent, QuotaState, Notification))
    # same project can be registered again after deletion
    make_account(client, "Personal 2", KEY_PERSONAL, "proj-one-1")


def test_alias_context_limit_is_model_property(client):
    acc = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    a = make_alias(client, acc["id"], "gemini-flash-personal")
    assert a["context_limit"] == 1_048_576 and a["output_limit"] == 65_536
    r = client.post("/api/aliases", headers=ADMIN, json={"account_id": acc["id"], "upstream_model": "unknown-model-x"})
    # Unknown model and nothing given: a common size, which the person can change, rather than a refusal.
    assert r.status_code == 201 and (r.json()["alias"]["context_limit"], r.json()["alias"]["output_limit"]) == (128000, 8192)


def test_legal_notice(client):
    r = client.get("/api/accounts/legal-notice", headers=ADMIN).json()
    assert "circumvent API limits" in r["text"] and r["version"]


def test_project_resource_name_is_normalized(client):
    """AI Studio shows 'projects/<number>'; it is stored as the bare project number."""
    acc = make_account(client, "Personal", KEY_PERSONAL, "projects/123456789012")
    assert acc["project_id"] == "123456789012" and acc["quota_scope"] == "project:123456789012"
    r = client.post("/api/accounts", headers=ADMIN, json={"display_name": "Same", "api_key": KEY_WORK, "tier": "paid",
                                                          "project_id": "123456789012"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "same_quota_scope"


def test_create_account_with_model_lists_it_in_opencode(client):
    make_account(client, "Pro", "AIzaPRO0000000000000000000000000000000", "pro-proj-1",
                 model="gemini-3.5-flash-lite", model_display_name="Gemini Flash (Pro)")
    aliases = client.get("/api/aliases", headers=ADMIN).json()
    assert [(a["display_name"], a["upstream_model"]) for a in aliases] == [("Gemini Flash (Pro)", "gemini-3.5-flash-lite")]


def test_create_account_with_unknown_model_rolls_back(client):
    r = client.post("/api/accounts", headers=ADMIN, json={
        "provider": "gemini", "display_name": "Pro", "api_key": "AIzaPRO0000000000000000000000000000000",
        "project_id": "pro-proj-1", "tier": "paid", "model": "gemini-3.5-flash-lite",
        "models": [{"model": "gemini-3.5-flash-lite"}]})   # the second alias clashes with the first
    assert r.status_code == 409
    assert client.get("/api/accounts", headers=ADMIN).json() == []


def test_deleting_a_model_removes_its_data(client):
    from app.database import session_scope
    from app.models import UsageEvent
    acc = make_account(client, "Personal", KEY_PERSONAL, "proj-one-1")
    a = make_alias(client, acc["id"], "gemini-flash-personal")
    pk = a["alias"]["id"] if "alias" in a else a["id"]
    with session_scope() as s:
        s.add(UsageEvent(account_id=acc["id"], alias_id="gemini-flash-personal", upstream_model="gemini-3.5-flash-lite", http_status=429))
    r = client.delete(f"/api/aliases/{pk}", headers=ADMIN)
    assert r.status_code == 200 and r.json()["deleted"]
    assert client.get("/api/aliases", headers=ADMIN).json() == []
    with session_scope() as s:
        assert s.query(UsageEvent).filter(UsageEvent.alias_id == "gemini-flash-personal").count() == 0
    make_alias(client, acc["id"], "gemini-flash-personal")  # the same model can be added again
