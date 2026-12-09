"""The opt-in switch to another FREE account when one is limited: never to or from a paid one."""
import httpx

from app.tests.conftest import ADMIN, KEY_PAID, KEY_PERSONAL, KEY_WORK, PROXY, fixture, make_account, make_alias
from app.tests.test_proxy import events, ok_body

MSG = {"messages": [{"role": "user", "content": "hi"}]}


def turn(client, on=True, others=True):
    r = client.put("/api/settings", headers=ADMIN, json={"auto_switch_free": on, "auto_switch_other_models": others})
    assert r.status_code == 200 and r.json()["auto_switch_free"] is on
    return r.json()


def limited_then_ok(gemini, limit="429_rpd_free_tier.synthetic.json"):
    """The first account answers 429, the next one 200 (told apart by the key they send)."""
    def answer(request):
        if KEY_PERSONAL in request.headers["authorization"]:
            return httpx.Response(429, json=fixture(limit)["body"])
        return httpx.Response(200, json=ok_body(content="from the other account"))
    return gemini.post("/chat/completions").mock(side_effect=answer)


def test_off_by_default_nothing_switches(client, two_accounts, gemini):
    route = limited_then_ok(gemini)
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})
    assert r.status_code in (429, 403) and route.call_count == 1
    assert "x-ocm-routed-via" not in r.headers


def test_a_limited_free_account_passes_the_request_to_another_free_one(client, two_accounts, gemini):
    turn(client)
    route = limited_then_ok(gemini)
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})
    assert r.status_code == 200 and r.json()["choices"][0]["message"]["content"] == "from the other account"
    assert r.headers["x-ocm-switched-from"] == "Personal" and "Work" in r.headers["x-ocm-routed-via"]
    assert [KEY_PERSONAL in c.request.headers["authorization"] for c in route.calls] == [True, False]
    # Usage tells the truth: the failure on the first account, the success on the second.
    p, t = two_accounts
    rows = events()
    assert rows[0][1] == p["id"] and rows[0][2] != 200 and (rows[-1][1], rows[-1][2]) == (t["id"], 200)


def test_a_paid_account_is_never_entered(client, two_accounts, gemini):
    paid = make_account(client, "Paid", KEY_PAID, "paid-proj-3", tier="paid")
    make_alias(client, paid["id"], "gemini-flash-paid")
    p, t = two_accounts
    client.patch(f"/api/aliases/{t['id']}", headers=ADMIN, json={"enabled": False})  # leave only the paid one as an option
    with_alias = client.get("/api/aliases", headers=ADMIN).json()
    work_alias = next(a["alias_id"] for a in with_alias if a["account_id"] == t["id"])
    client.patch(f"/api/aliases/{work_alias}", headers=ADMIN, json={"enabled": False})
    turn(client)
    route = limited_then_ok(gemini)
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})
    assert r.status_code != 200 and route.call_count == 1
    assert all(KEY_PAID not in c.request.headers["authorization"] for c in route.calls)


def test_a_paid_account_is_not_left_either(client, gemini):
    paid = make_account(client, "Paid", KEY_PAID, "paid-proj-3", tier="paid")
    make_alias(client, paid["id"], "gemini-flash-paid")
    free = make_account(client, "Personal", KEY_PERSONAL, "personal-proj-1")
    make_alias(client, free["id"], "gemini-flash-personal")
    turn(client)
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-paid", **MSG})
    assert r.status_code in (429, 403) and route.call_count == 1


def test_two_keys_of_one_project_cannot_even_be_added_so_they_never_count_as_two(client):
    make_account(client, "Personal", KEY_PERSONAL, "same-project-1")
    r = client.post("/api/accounts", headers=ADMIN, json={"provider": "gemini", "display_name": "Twin", "api_key": KEY_WORK,
                                                          "project_id": "same-project-1", "tier": "free", "legitimacy_ack": True,
                                                          "legitimacy_reason": "twin"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "same_quota_scope"


def test_every_free_account_limited_gives_the_usual_error(client, two_accounts, gemini):
    turn(client)
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})
    assert r.status_code in (429, 403) and route.call_count == 2
    assert r.json()["error"]["code"] == "daily_limit"


def test_an_error_that_would_repeat_is_not_switched(client, two_accounts, gemini):
    turn(client)
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(400, json=fixture("400_context_too_long.synthetic.json")["body"]))
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})
    assert r.status_code == 400 and route.call_count == 1


def test_a_blocked_account_is_skipped_without_calling_the_provider(client, two_accounts, gemini):
    turn(client)
    route = limited_then_ok(gemini)
    client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})   # blocks Personal
    before = route.call_count
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})
    assert r.status_code == 200 and route.call_count == before + 1   # straight to Work, Personal not asked again


def test_a_different_free_model_only_when_allowed(client, gemini):
    a = make_account(client, "Personal", KEY_PERSONAL, "personal-proj-1")
    b = make_account(client, "Work", KEY_WORK, "work-proj-2")
    make_alias(client, a["id"], "gemini-flash-personal", upstream="gemini-3.5-flash-lite")
    make_alias(client, b["id"], "gemini-pro-work", upstream="gemini-3.5-pro", context_limit=1000000, output_limit=64000)
    turn(client, others=False)
    route = limited_then_ok(gemini)
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})
    assert r.status_code != 200 and route.call_count == 1
    turn(client, others=True)
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})
    assert r.status_code == 200


def test_signatures_of_a_tool_call_follow_the_conversation_to_the_other_account():
    from app.providers.gemini import ThoughtSignatureCache
    cache = ThoughtSignatureCache()
    cache.put(1, "call_abc", {"google": {"thought_signature": "sig"}})
    assert cache.get(1, "call_abc") == {"google": {"thought_signature": "sig"}}
    assert cache.get(2, "call_abc") == {"google": {"thought_signature": "sig"}}   # another account of the same person
    assert cache.get(2, "call_other") is None
