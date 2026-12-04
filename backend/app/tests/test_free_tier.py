import httpx
import pytest
import respx

from app.services import free_tier, model_catalog
from app.tests.conftest import ADMIN, CATALOG, GEMINI, PRICING


def section(title, slug, ids, value):
    links = " and ".join(f"[`{i}`](/docs/models/{i})" for i in ids)
    return f"""## {title}  {{% id="{slug}" %}}

*{links}*

{{% table %}}
  * Feature
  * Free Tier
  * Paid Tier, per 1M tokens in USD

  ---

  * Input price
  * {value}
  * $1.00
{{% /table %}}

{{% table %}}
  * Input price
  * Not available
  * $0.50
{{% /table %}}

"""


PAGE = (section("Flash", "gemini-x-flash", ["gemini-x-flash"], "Free of charge")
        + section("Pro", "gemini-x-pro", ["gemini-x-pro", "gemini-x-pro-tools"], "Not available")
        + section("Gemma 9", "gemma-9", [], "Free of charge"))


@pytest.fixture(autouse=True)
def _fresh():
    free_tier._cache.update(at=0.0, models={}, families={})
    model_catalog._cache.update(at=1e12, data={"google": {"models": {}}})
    yield


def test_parse_uses_the_first_table_of_each_section():
    models, families = free_tier.parse(PAGE)
    assert models == {"gemini-x-flash": True, "gemini-x-pro": False, "gemini-x-pro-tools": False}
    assert families == {"gemma-9": True}


@pytest.mark.parametrize("status,body,checked", [(200, PAGE, True), (200, "<html>redesigned</html>", False), (500, "", False)])
def test_listed_gemini_models_carry_free_tier(client, status, body, checked):
    names = ["gemini-x-flash", "gemini-x-pro", "gemma-9-31b", "gemini-unlisted"]
    with respx.mock(assert_all_called=False) as mock:
        mock.get(CATALOG).mock(return_value=httpx.Response(200, json={}))
        mock.get(PRICING).mock(return_value=httpx.Response(status, text=body))
        mock.get(url__startswith=GEMINI).mock(return_value=httpx.Response(200, json={"data": [{"id": f"models/{n}"} for n in names]}))
        r = client.post("/api/accounts/provider-models", headers=ADMIN,
                        json={"provider": "gemini", "api_key": "AIzaSyFAKE000000000000000000000000009"})
    assert r.status_code == 200, r.text
    got = {m["id"]: m["free_tier"] for m in r.json()["models"]}
    assert r.json()["pricing_checked"] is checked
    expected = [True, False, True, None] if checked else [None] * 4
    assert got == dict(zip(names, expected))


def test_account_models_flag_models_the_provider_refused(client):
    from app.database import session_scope
    from app.models import UsageEvent
    from app.tests.conftest import KEY_PERSONAL
    with respx.mock(assert_all_called=False) as mock:
        mock.get(CATALOG).mock(return_value=httpx.Response(200, json={}))
        mock.get(PRICING).mock(return_value=httpx.Response(200, text=PAGE))
        mock.get(url__startswith=GEMINI).mock(return_value=httpx.Response(200, json={"data": [{"id": "models/gemini-x-flash"}, {"id": "models/gemini-old"}]}))
        r = client.post("/api/accounts", headers=ADMIN, json={"provider": "gemini", "display_name": "G", "api_key": KEY_PERSONAL,
                        "project_id": "proj-one", "tier": "free", "legitimacy_ack": True, "legitimacy_reason": "mine",
                        "models": [{"model": "gemini-x-flash", "context_limit": 1000, "output_limit": 100}]})
        assert r.status_code == 201, r.text
        acc_id = r.json()["account"]["id"]
        with session_scope() as s:
            s.add(UsageEvent(account_id=acc_id, alias_id="x", upstream_model="gemini-old", http_status=404,
                             error_class="model_unavailable"))
        models = {m["id"]: m for m in client.get(f"/api/accounts/{acc_id}/models", headers=ADMIN).json()["models"]}
    assert models["gemini-old"]["refused"] is True and models["gemini-x-flash"]["refused"] is False


def test_model_names_follow_the_account(client):
    from app.services.model_names import pretty
    assert pretty("gemini-3.1-flash-lite") == "Gemini 3.1 Flash Lite" and pretty("gemini-3.8-flash-tts") == "Gemini 3.8 Flash TTS"
    with respx.mock(assert_all_called=False) as mock:
        mock.get(CATALOG).mock(return_value=httpx.Response(200, json={}))
        r = client.post("/api/accounts", headers=ADMIN, json={"provider": "gemini", "display_name": "Old", "api_key": "AIzaSyFAKE000000000000000000000000077",
                        "project_id": "proj-names", "tier": "free", "legitimacy_ack": True, "legitimacy_reason": "mine",
                        "models": [{"model": "gemini-x-flash", "context_limit": 1000, "output_limit": 100}]})
    assert r.status_code == 201, r.text
    acc = r.json()["account"]["id"]
    names = lambda: [a["display_name"] for a in client.get("/api/aliases", headers=ADMIN).json() if a["account_id"] == acc]
    assert names() == ["Old - Gemini X Flash"]
    client.patch(f"/api/accounts/{acc}", headers=ADMIN, json={"display_name": "New"})
    assert names() == ["New - Gemini X Flash"]
