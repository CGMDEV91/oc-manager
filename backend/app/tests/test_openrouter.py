import json

import httpx
import pytest
import respx

from app.database import session_scope
from app.models import QuotaState, UsageEvent
from app.services import model_catalog
from app.tests.conftest import ADMIN, CATALOG, OPENROUTER, PROXY

KEY_A = "sk-or-v1-FAKEaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa01"
KEY_B = "sk-or-v1-FAKEbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb02"
KEY_A2 = "sk-or-v1-FAKEcccccccccccccccccccccccccccccccccccccccccccccccccccc03"  # a second key of user_a
FREE, PAID = "vendor/coder-x:free", "vendor/coder-x"
MODELS = {"data": [
    {"id": FREE, "name": "Coder X (free)", "context_length": 262144, "pricing": {"prompt": "0", "completion": "0"},
     "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]},
     "top_provider": {"max_completion_tokens": 32000}, "supported_parameters": ["tools", "reasoning"]},
    {"id": PAID, "name": "Coder X", "context_length": 262144, "pricing": {"prompt": "0.0000003", "completion": "0.0000012"},
     "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["text"]},
     "top_provider": {"max_completion_tokens": 32000}, "supported_parameters": ["tools"]},
    {"id": "vendor/painter", "name": "Painter", "context_length": 4096, "pricing": {"prompt": "0", "completion": "0"},
     "architecture": {"input_modalities": ["text"], "output_modalities": ["image"]}, "supported_parameters": []},
]}


@pytest.fixture
def upstream():
    model_catalog._cache.update(at=1e12, data={})
    with respx.mock(assert_all_called=False) as mock:
        mock.get(CATALOG).mock(return_value=httpx.Response(200, json={}))
        mock.get(f"{OPENROUTER}/models/user").mock(return_value=httpx.Response(200, json=MODELS))
        mock.get(f"{OPENROUTER}/key").mock(side_effect=lambda req: httpx.Response(200, json={"data": {
            "creator_user_id": "user_b" if KEY_B in req.headers["authorization"] else "user_a",
            # user_a never bought credits (50 free requests a day); user_b did (1000).
            "is_free_tier": KEY_B not in req.headers["authorization"]}}))
        yield mock


def load(client, key):
    r = client.post("/api/accounts/provider-models", headers=ADMIN, json={"provider": "openrouter", "api_key": key})
    assert r.status_code == 200, r.text
    return r.json()


def create(client, name, key, owner, tier="free", models=None):
    body = {"provider": "openrouter", "display_name": name, "api_key": key, "project_id": owner, "tier": tier,
            "models": models or [{"model": FREE, "context_limit": 262144, "output_limit": 32000}]}
    if tier == "free":
        body |= {"legitimacy_ack": True, "legitimacy_reason": name}
    return client.post("/api/accounts", headers=ADMIN, json=body)


def test_lists_text_models_with_price_and_owner(client, upstream):
    out = load(client, KEY_A)
    models = {m["id"]: m for m in out["models"]}
    assert set(models) == {FREE, PAID}  # image-only models are left out
    assert models[FREE]["free_tier"] is True and models[PAID]["free_tier"] is False
    assert models[PAID]["price_in"] == 0.3 and models[PAID]["vision"] is True and models[FREE]["reasoning"] is True
    assert out["owner"] == "user_a" and out["pricing_checked"] is True
    assert client.get("/api/accounts", headers=ADMIN).json() == []


def test_free_account_needs_the_notice(client, upstream):
    r = client.post("/api/accounts", headers=ADMIN, json={"provider": "openrouter", "display_name": "A", "api_key": KEY_A,
                                                          "project_id": "user_a", "tier": "free", "models": []})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "legitimacy_ack_required"
    assert "OpenRouter" in client.get("/api/accounts/legal-notice", headers=ADMIN).json()["texts"]["openrouter"]


def test_several_accounts_but_one_quota_per_user(client, upstream):
    assert create(client, "Personal", KEY_A, "user_a").status_code == 201
    assert create(client, "Work", KEY_B, "user_b").status_code == 201
    # The owner comes from OpenRouter, not from the form: a made-up owner does not open a second quota.
    r = create(client, "Again", KEY_A2, "someone_else")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "same_quota_scope"
    scopes = sorted(a["quota_scope"] for a in client.get("/api/accounts", headers=ADMIN).json())
    assert scopes == ["openrouter-user:user_a", "openrouter-user:user_b"]


def test_free_and_paid_models_in_their_own_sections(client, upstream, settings):
    create(client, "Personal", KEY_A, "user_a", tier="paid", models=[
        {"model": FREE, "context_limit": 262144, "output_limit": 32000}, {"model": PAID, "context_limit": 262144, "output_limit": 32000}])
    prov = json.loads(settings.opencode_config_path.read_text())["provider"]
    assert prov["fam-openrouter-free"]["name"] == "OCH - OpenRouter Free" and prov["fam-openrouter"]["name"] == "OCH - OpenRouter"
    assert prov["fam-openrouter"]["options"]["baseURL"] == "http://127.0.0.1:8787/openrouter/v1"
    assert len(prov["fam-openrouter-free"]["models"]) == 1 and len(prov["fam-openrouter"]["models"]) == 1
    names = [a["display_name"] for a in client.get("/api/aliases", headers=ADMIN).json()]
    assert sorted(names) == ["Personal - Coder X", "Personal - Coder X (free)"]
    assert KEY_A not in settings.opencode_config_path.read_text()


@pytest.fixture
def free_alias(client, upstream):
    create(client, "Personal", KEY_A, "user_a")
    return client.get("/api/aliases", headers=ADMIN).json()[0]["alias_id"]


def test_chat_stream_relayed_with_usage(client, upstream, free_alias):
    stream = ('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'
              'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":30,"completion_tokens":5}}\n\n'
              'data: [DONE]\n\n')
    route = upstream.post(f"{OPENROUTER}/chat/completions").mock(return_value=httpx.Response(
        200, headers={"content-type": "text/event-stream"}, content=stream.encode()))
    r = client.post("/openrouter/v1/chat/completions", headers=PROXY,
                    json={"model": free_alias, "messages": [{"role": "user", "content": "x"}], "stream": True})
    assert r.text == stream
    sent = json.loads(route.calls[0].request.content)
    assert sent["model"] == FREE and sent["stream_options"]["include_usage"] is True
    assert route.calls[0].request.headers["authorization"] == f"Bearer {KEY_A}"
    with session_scope() as s:
        ev = s.query(UsageEvent).order_by(UsageEvent.id.desc()).first()
        assert (ev.input_tokens, ev.output_tokens, ev.http_status) == (30, 5, 200)


def test_free_daily_limit_blocks_until_reset_without_retrying(client, upstream, free_alias):
    route = upstream.post(f"{OPENROUTER}/chat/completions").mock(return_value=httpx.Response(429, headers={
        "x-ratelimit-limit": "50", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "4102444800000"}, json={
        "error": {"code": 429, "message": "Rate limit exceeded: free-models-per-day", "metadata": {}}}))
    body = {"model": free_alias, "messages": [{"role": "user", "content": "x"}]}
    r = client.post("/openrouter/v1/chat/completions", headers=PROXY, json=body)
    assert r.status_code in (429, 403) and "daily" in r.json()["error"]["message"]
    assert "midnight UTC" in r.json()["error"]["message"]
    client.post("/openrouter/v1/chat/completions", headers=PROXY, json=body)
    assert route.call_count == 1  # blocked locally until the reset: nothing retried or switched
    with session_scope() as s:
        assert s.query(QuotaState).filter(QuotaState.blocked_until.isnot(None)).count() == 1


def test_per_minute_limit_and_no_credits(client, upstream, free_alias):
    upstream.post(f"{OPENROUTER}/chat/completions").mock(side_effect=[
        httpx.Response(429, headers={"retry-after": "7"}, json={"error": {"code": 429, "message": "Rate limit exceeded"}}),
    ])
    r = client.post("/openrouter/v1/chat/completions", headers=PROXY, json={"model": free_alias, "messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 429 and "per-minute" in r.json()["error"]["message"]
    from app.providers.openrouter import OpenRouterAdapter
    ce = OpenRouterAdapter(OPENROUTER).classify_error(402, {"error": {"code": 402, "message": "Insufficient credits"}})
    assert ce.error_class.value == "quota_exhausted"


def _limits(client, acc_id):
    rows = client.get(f"/api/accounts/{acc_id}/limits", headers=ADMIN).json()["limits"]
    return {(r["model"], r["dimension"]): r["limit"] for r in rows if r["limit"]}


def test_free_models_get_their_documented_limits_so_the_account_shows_a_bar(client, upstream):
    a = create(client, "Personal", KEY_A, "user_a", tier="paid", models=[
        {"model": FREE, "context_limit": 262144, "output_limit": 32000}, {"model": PAID, "context_limit": 262144, "output_limit": 32000}]).json()
    assert _limits(client, a["account"]["id"]) == {(FREE, "rpd"): 50, (FREE, "rpm"): 20}   # the paid model has none
    b = create(client, "Work", KEY_B, "user_b").json()
    assert _limits(client, b["account"]["id"])[(FREE, "rpd")] == 1000                     # credits bought


def test_a_limit_set_by_hand_wins(client, upstream):
    acc = create(client, "Personal", KEY_A, "user_a").json()["account"]
    client.put(f"/api/accounts/{acc['id']}/limits", headers=ADMIN, json={"model": FREE, "dimension": "rpd", "limit": 200})
    assert _limits(client, acc["id"])[(FREE, "rpd")] == 200


def test_free_requests_count_together_and_the_day_is_utc(client, upstream):
    from datetime import datetime, timedelta, timezone
    from app.models import Account
    from app.models.provider import QuotaDimension
    from app.services import quota_manager
    acc = create(client, "Personal", KEY_A, "user_a").json()["account"]
    now = datetime(2026, 12, 9, 6, 0, tzinfo=timezone.utc)   # 22:00 the day before in California
    with session_scope() as s:
        for model, age in ((FREE, 1), ("other/model:free", 2), (PAID, 1), (FREE, 7)):   # 7 h ago is yesterday in UTC
            s.add(UsageEvent(account_id=acc["id"], alias_id="x", upstream_model=model, http_status=200, ts=now - timedelta(hours=age)))
    with session_scope() as s:
        used, resets = quota_manager.live_used(s, acc["id"], FREE, QuotaDimension.rpd, now)
        assert used == 2                                   # both free models, not the paid one, not yesterday
        assert resets == datetime(2026, 12, 10, tzinfo=timezone.utc)
        assert quota_manager.day_zone(s.get(Account, acc["id"])).key == "UTC"
