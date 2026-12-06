"""Looking after the Office pet: time, actions, sleep and treats from work (docs/pet-care-plan.md)."""
import pytest

from app.services import pet_care
from app.services.pet_care import NotNow, act, grant, public, state_at
from app.tests.conftest import ADMIN, PROXY

T0 = 1_800_000_000.0   # a fixed clock, in seconds
MIN = 60


def test_mood_and_fullness_go_down_slowly_but_never_below_the_floor():
    s = pet_care.fresh(T0)
    assert public(s, T0 + 10 * MIN)["mood"] == 69
    assert public(s, T0 + 15 * MIN)["fullness"] == 69
    week_later = public(s, T0 + 7 * 24 * 3600)
    assert week_later["mood"] == 70 - 12 and week_later["fullness"] == 70 - 8   # only 2 hours counted
    low = {**s, "mood": 26.0, "fullness": 26.0}
    assert public(low, T0 + 2 * 3600)["mood"] == 25 and public(low, T0 + 2 * 3600)["fullness"] == 25


def test_playing_tires_it_until_it_falls_asleep_and_it_recovers_with_time():
    s, now, animations = pet_care.fresh(T0), T0, []
    for _ in range(7):
        s, animation = act(s, "play", now)
        animations.append(animation)
    assert animations == ["play"] * 5 + ["play_tired", "exhausted"]
    view = public(s, now)
    assert view["asleep"] and view["status"] == "sleeping" and view["wakes_in_s"] == 30 * MIN and not view["can_wake"]
    with pytest.raises(NotNow, match="sleeping"):
        act(s, "play", now)
    with pytest.raises(NotNow, match="Too tired.*15 min"):
        act(s, "wake", now + 15 * MIN)
    assert act(s, "pet", now)[1] == "pet_sleep"
    assert not public(s, now + 31 * MIN)["asleep"]


def test_rest_and_wake():
    s, _ = act(pet_care.fresh(T0), "rest", T0)
    assert public(s, T0)["can_wake"] and public(s, T0)["wakes_in_s"] == 10 * MIN
    assert not public(s, T0 + 11 * MIN)["asleep"]   # a short nap when it was not tired
    s, animation = act(s, "wake", T0 + MIN)
    assert animation == "wake" and not s["asleep"]
    with pytest.raises(NotNow):
        act(s, "wake", T0 + MIN)


def test_treats_feed_it_and_are_kept_when_it_is_not_hungry():
    s, animation = act(pet_care.fresh(T0), "treat", T0)
    assert animation == "treat" and s["treats"] == 2 and s["fullness"] == 90 and s["mood"] == 80
    s, _ = act(s, "treat", T0)
    s, animation = act(s, "treat", T0)
    assert animation == "refuse" and s["treats"] == 1
    with pytest.raises(NotNow, match="finished work"):
        act({**s, "treats": 0, "fullness": 30.0}, "treat", T0)


def test_petting_raises_mood_once_every_ten_seconds():
    s, _ = act(pet_care.fresh(T0), "pet", T0)
    s, _ = act(s, "pet", T0 + 5)
    assert round(s["mood"]) == 73
    s, _ = act(s, "pet", T0 + 11)
    assert round(s["mood"]) == 76


def test_bond_grows_once_a_day():
    s, _ = act(pet_care.fresh(T0), "pet", T0)
    s, _ = act(s, "play", T0 + 20)
    assert s["bond"] == 1
    s, _ = act(s, "pet", T0 + 24 * 3600)
    assert s["bond"] == 2


def test_treats_come_from_finished_work_with_a_daily_cap():
    facts = [("turns", "build", 1), ("tools", "build", 50), ("skills", None, 1)]
    s = grant(None, facts, T0)
    assert s["treats"] == 5 and s["treats_today"] == 2
    assert grant(s, [("tools", "build", 10)], T0) is None   # tools, tokens and the like give nothing
    s = grant(s, [("turns", "build", 30)], T0)
    assert s["treats_today"] == 10 and s["treats"] == 13
    assert grant(s, [("turns", "build", 1)], T0) is None
    assert grant(s, [("turns", "build", 1)], T0 + 24 * 3600)["treats"] == 14
    assert grant({**s, "treats": 20, "treats_today": 0}, [("turns", "x", 1)], T0) is None


def test_the_api_looks_after_it_and_unlocks_care_achievements(client):
    assert client.get("/api/office/pet", headers=ADMIN).json()["status"] == "content"
    r = client.post("/api/office/pet/actions", json={"action": "treat"}, headers=ADMIN).json()
    assert r["animation"] == "treat" and r["state"]["treats"] == 2
    assert client.post("/api/office/pet/actions", json={"action": "wake"}, headers=ADMIN).status_code == 409
    assert client.post("/api/office/pet/actions", json={"action": "feed"}, headers=ADMIN).status_code == 422
    assert client.post("/api/office/pet/actions", json={"action": "pet"}).status_code == 401
    unlocked = {a["id"] for a in client.get("/api/office/progress", headers=ADMIN).json()["achievements"] if a["unlocked_at"]}
    assert "first_treat" in unlocked
    body = {"v": 1, "src": "0e1f2a3b", "events": [{"seq": 1, "ts": 1, "type": "busy", "session": "s1", "agent": "build"},
                                               {"seq": 2, "ts": 2, "type": "idle", "session": "s1", "agent": "build"}]}
    assert client.post("/office/events", json=body, headers=PROXY).status_code == 200
    assert client.get("/api/office/pet", headers=ADMIN).json()["treats"] == 3


def test_minigames_are_remembered_and_unlock_game_night(client):
    for game in ("fetch", "hide", "fetch"):
        r = client.post("/api/office/pet/actions", json={"action": "play", "game": game}, headers=ADMIN)
        assert r.status_code == 200 and r.json()["animation"] == "play"
    assert r.json()["state"]["games"] == ["fetch", "hide"]
    assert client.post("/api/office/pet/actions", json={"action": "play", "game": "chess"}, headers=ADMIN).status_code == 422
    unlocked = lambda: {a["id"] for a in client.get("/api/office/progress", headers=ADMIN).json()["achievements"] if a["unlocked_at"]}
    assert "game_night" not in unlocked()
    client.post("/api/office/pet/actions", json={"action": "play", "game": "bubbles"}, headers=ADMIN)
    assert "game_night" in unlocked()
    with pytest.raises(NotNow):
        act(pet_care.fresh(T0), "play", T0, "chess")
