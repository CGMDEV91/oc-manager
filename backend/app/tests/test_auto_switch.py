"""OpenCode Harbor Autoswitch: a virtual model that uses the free accounts one after another, only while it is on."""
import httpx

from app.tests.conftest import ADMIN, KEY_PAID, KEY_PERSONAL, KEY_WORK, PROXY, fixture, make_account, make_alias
from app.tests.test_proxy import events, ok_body

MSG = {"messages": [{"role": "user", "content": "hi"}]}
AUTO = {"model": "och-autoswitch", **MSG}
URL = "/autoswitch/v1/chat/completions"


def turn(client, on=True):
    r = client.put("/api/settings", headers=ADMIN, json={"auto_switch_free": on})
    assert r.status_code == 200 and r.json()["auto_switch_free"] is on


def limited_then_ok(gemini, limit="429_rpd_free_tier.synthetic.json"):
    """The first account answers 429, the next one 200 (told apart by the key they send)."""
    def answer(request):
        if KEY_PERSONAL in request.headers["authorization"]:
            return httpx.Response(429, json=fixture(limit)["body"])
        return httpx.Response(200, json=ok_body(content="from the other account"))
    return gemini.post("/chat/completions").mock(side_effect=answer)


def test_off_it_says_so_and_calls_nothing(client, two_accounts, gemini):
    route = limited_then_ok(gemini)
    r = client.post(URL, headers=PROXY, json=AUTO)
    assert r.status_code == 403 and r.json()["error"]["code"] == "autoswitch_disabled"
    assert "dashboard" in r.json()["error"]["message"] and route.call_count == 0


def test_the_models_of_each_account_never_jump_even_when_it_is_on(client, two_accounts, gemini):
    turn(client)
    route = limited_then_ok(gemini)
    r = client.post("/v1/chat/completions", headers=PROXY, json={"model": "gemini-flash-personal", **MSG})
    assert r.status_code != 200 and route.call_count == 1 and "x-och-routed-via" not in r.headers


def test_a_limited_free_account_passes_the_request_to_the_next_one(client, two_accounts, gemini):
    turn(client)
    route = limited_then_ok(gemini)
    r = client.post(URL, headers=PROXY, json=AUTO)
    assert r.status_code == 200 and r.json()["choices"][0]["message"]["content"] == "from the other account"
    assert "Work" in r.headers["x-och-routed-via"]
    assert [KEY_PERSONAL in c.request.headers["authorization"] for c in route.calls] == [True, False]
    p, t = two_accounts   # Usage tells the truth: the failure on the first account, the success on the second
    rows = events()
    assert rows[0][1] == p["id"] and rows[0][2] != 200 and (rows[-1][1], rows[-1][2]) == (t["id"], 200)


def test_it_stays_on_the_account_that_answered_and_skips_the_blocked_one(client, two_accounts, gemini):
    turn(client)
    route = limited_then_ok(gemini)
    client.post(URL, headers=PROXY, json=AUTO)   # blocks Personal
    before = route.call_count
    r = client.post(URL, headers=PROXY, json=AUTO)
    assert r.status_code == 200 and route.call_count == before + 1   # straight to Work


def test_a_paid_account_is_never_used(client, gemini):
    paid = make_account(client, "Paid", KEY_PAID, "paid-proj-3", tier="paid")
    make_alias(client, paid["id"], "gemini-flash-paid")
    free = make_account(client, "Personal", KEY_PERSONAL, "personal-proj-1")
    make_alias(client, free["id"], "gemini-flash-personal")
    turn(client)
    route = limited_then_ok(gemini)
    r = client.post(URL, headers=PROXY, json=AUTO)
    assert r.status_code != 200 and route.call_count == 1
    assert all(KEY_PAID not in c.request.headers["authorization"] for c in route.calls)


def test_two_keys_of_one_project_cannot_even_be_added_so_they_never_count_as_two(client):
    make_account(client, "Personal", KEY_PERSONAL, "same-project-1")
    r = client.post("/api/accounts", headers=ADMIN, json={"provider": "gemini", "display_name": "Twin", "api_key": KEY_WORK,
                                                          "project_id": "same-project-1", "tier": "free", "legitimacy_ack": True,
                                                          "legitimacy_reason": "twin"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "same_quota_scope"


def test_every_free_account_limited_gives_the_usual_error(client, two_accounts, gemini):
    turn(client)
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(429, json=fixture("429_rpd_free_tier.synthetic.json")["body"]))
    r = client.post(URL, headers=PROXY, json=AUTO)
    assert r.status_code in (429, 403) and route.call_count == 2 and r.json()["error"]["code"] == "daily_limit"


def test_no_free_account_at_all_says_what_to_do(client):
    turn(client)
    r = client.post(URL, headers=PROXY, json=AUTO)
    assert r.status_code == 503 and r.json()["error"]["code"] == "no_free_account"


def test_an_error_that_would_repeat_is_not_switched(client, two_accounts, gemini):
    turn(client)
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(400, json=fixture("400_context_too_long.synthetic.json")["body"]))
    r = client.post(URL, headers=PROXY, json=AUTO)
    assert r.status_code == 400 and route.call_count == 1


def test_claude_code_uses_it_through_the_messages_route(client, two_accounts, gemini):
    body = {"model": "och-autoswitch", "max_tokens": 50, "messages": [{"role": "user", "content": "hi"}]}
    off = client.post("/anthropic/v1/messages", headers=PROXY, json=body)
    assert off.status_code == 403 and off.json()["error"]["type"] == "permission_error"
    turn(client)
    limited_then_ok(gemini)
    r = client.post("/anthropic/v1/messages", headers=PROXY, json=body)
    assert r.status_code == 200 and r.json()["type"] == "message"
    assert r.json()["content"][0]["text"] == "from the other account"


def test_opencode_gets_its_own_section_with_the_virtual_model(client, two_accounts):
    cfg = client.get("/api/opencode/preview", headers=ADMIN).json()["config"]
    sec = cfg["provider"]["fam-autoswitch"]
    assert sec["name"] == "OpenCode Harbor Autoswitch" and sec["options"]["baseURL"].endswith("/autoswitch/v1")
    assert list(sec["models"]) == ["och-autoswitch"]


def test_signatures_of_a_tool_call_follow_the_conversation_to_the_other_account():
    from app.providers.gemini import ThoughtSignatureCache
    cache = ThoughtSignatureCache()
    cache.put(1, "call_abc", {"google": {"thought_signature": "sig"}})
    assert cache.get(1, "call_abc") == {"google": {"thought_signature": "sig"}}
    assert cache.get(2, "call_abc") == {"google": {"thought_signature": "sig"}}   # another account of the same person
    assert cache.get(2, "call_other") is None


def test_the_person_chooses_which_accounts_take_part_and_in_which_order(client, two_accounts, gemini):
    p, t = two_accounts
    turn(client)
    route = gemini.post("/chat/completions").mock(return_value=httpx.Response(200, json=ok_body(content="ok")))
    r = client.put("/api/settings", headers=ADMIN, json={"autoswitch_order": [t["id"], p["id"]]})
    assert r.json()["autoswitch_order"] == [t["id"], p["id"]]
    client.post(URL, headers=PROXY, json=AUTO)
    assert KEY_WORK in route.calls[0].request.headers["authorization"]   # Work first now
    client.put("/api/settings", headers=ADMIN, json={"autoswitch_excluded": [t["id"]]})
    client.post(URL, headers=PROXY, json=AUTO)
    assert KEY_PERSONAL in route.calls[1].request.headers["authorization"]   # Work is out
    client.put("/api/settings", headers=ADMIN, json={"autoswitch_excluded": [t["id"], p["id"]]})
    assert client.post(URL, headers=PROXY, json=AUTO).json()["error"]["code"] == "no_free_account"


def test_the_model_id_from_before_the_rename_still_works(client, two_accounts, gemini):
    turn(client)
    limited_then_ok(gemini)
    old = {"model": "ocm-autoswitch", **MSG}
    assert client.post(URL, headers=PROXY, json=old).status_code == 200
    body = {"model": "ocm-autoswitch", "max_tokens": 50, "messages": [{"role": "user", "content": "hi"}]}
    assert client.post("/anthropic/v1/messages", headers=PROXY, json=body).status_code == 200
