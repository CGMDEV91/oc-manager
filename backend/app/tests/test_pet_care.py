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
    assert public(s, T0)["can_wake"] and 5 * MIN <= public(s, T0)["wakes_in_s"] <= 10 * MIN
    assert not public(s, T0 + 21 * MIN)["asleep"]   # a short nap when it was not tired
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
    assert grant(s, [("turns", "build", 1)], T0)["treats"] == 13   # at the cap: no treat, only a cheer
    assert grant(s, [("turns", "build", 1)], T0 + 24 * 3600)["treats"] == 14
    assert grant({**s, "treats": 20, "treats_today": 0}, [("turns", "x", 1)], T0)["treats"] == 20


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


def sleeping(now=T0, energy=0.0, **over):
    """A pet that collapsed: asleep until 60 energy, at `energy`."""
    return {**pet_care.fresh(now), "asleep": True, "energy": energy, "wake_at": 60.0, "slept_at": now, **over}


def test_tucking_in_and_a_planned_nap_recover_faster():
    plain = public(sleeping(), T0 + 10 * MIN)["energy"]
    tucked, animation = act(sleeping(), "tuck", T0)
    assert animation == "tuck" and public(tucked, T0 + 10 * MIN)["energy"] == plain * 1.5
    with pytest.raises(NotNow, match="already tucked"):
        act(tucked, "tuck", T0)
    with pytest.raises(NotNow, match="sleeping pet"):
        act(pet_care.fresh(T0), "tuck", T0)
    assert public(tucked, T0)["wakes_in_s"] == 20 * MIN   # 30 min without the blanket
    planned, _ = act({**pet_care.fresh(T0), "energy": 50.0}, "rest", T0)
    assert public(planned, T0 + 10 * MIN)["energy"] == 50 + 10 * 2 * 1.25
    woken = state_at(tucked, T0 + 40 * MIN)   # it woke up by itself
    assert not woken["asleep"] and not woken["tucked"] and not woken["planned"]


def test_warm_milk_costs_treats_wakes_it_at_60_and_has_a_cooldown():
    s = sleeping(energy=40.0)
    s, animation = act(s, "milk", T0)
    assert animation == "milk" and s["treats"] == 1 and not s["asleep"]   # 40 + 25 reaches 60
    with pytest.raises(NotNow, match="costs 2 treats"):
        act(sleeping(energy=0.0, treats=1), "milk", T0)
    s, _ = act(sleeping(energy=0.0), "milk", T0)
    assert s["asleep"] and round(s["energy"]) == 25
    with pytest.raises(NotNow, match="warm milk lately"):
        act({**s, "treats": 5}, "milk", T0 + 3 * MIN)
    later = {**sleeping(now=T0 + 61 * MIN, energy=0.0), "milk_at": T0}
    assert act(later, "milk", T0 + 61 * MIN)[1] == "milk"
    with pytest.raises(NotNow, match="sleeping pet"):
        act(pet_care.fresh(T0), "milk", T0)


def test_the_team_sings_a_lullaby_with_a_cap_and_never_for_tokens():
    s = grant(sleeping(), [("turns", "build", 2), ("tokens", None, 5_000_000)], T0)
    assert s["energy"] == 6 and s["lullaby"] == 6 and s["cheer"]["kind"] == "done"
    s = grant(s, [("turns", "build", 50)], T0)
    assert s["lullaby"] == 30 and s["energy"] == 30   # capped for this nap
    assert grant(pet_care.fresh(T0), [("tools", "build", 9)], T0) is None
    awake = grant(pet_care.fresh(T0), [("turns", "build", 1)], T0)
    assert awake["energy"] == 100 and awake["cheer"]["at"] == T0   # awake: only the cheer
    assert grant(pet_care.fresh(T0), [("recovered_429", "build", 1)], T0)["cheer"]["kind"] == "recovered"
    assert state_at(s, T0 + 60 * MIN)["lullaby"] == 0   # a new nap starts from nothing


def test_favourite_food_is_found_by_trying():
    s = pet_care.fresh(T0)
    favourite = s["favourite"]
    assert public(s, T0)["favourite"] is None
    other = next(f for f in pet_care.FOODS if f != favourite)
    s, _ = act(s, "treat", T0, option=other)
    assert "loved" not in s["last"] and public(s, T0)["favourite"] is None
    s, _ = act({**s, "fullness": 30.0}, "treat", T0, option=favourite)
    assert s["last"]["loved"] and public(s, T0)["favourite"] == favourite
    with pytest.raises(NotNow, match="Unknown treat"):
        act(s, "treat", T0, option="pizza")


def test_stars_scores_and_the_shop():
    s, _ = act(pet_care.fresh(T0), "play", T0, "disc", 25)
    assert s["stars"] == 3 and s["best"]["disc"] == 25 and "high" not in s["last"]
    s, _ = act(s, "play", T0, "disc", 28)
    assert s["stars"] == 6 and s["last"]["high"] and s["best"]["disc"] == 28
    s, _ = act(s, "play", T0, "fetch")   # no score: one star
    assert s["stars"] == 7
    s, _ = act(s, "play", T0, "catch", 999)   # a score above the top is capped
    assert s["best"]["catch"] == 40
    with pytest.raises(NotNow, match="Not enough stars"):
        act({**s, "stars": 5}, "buy", T0, option="hat_cap")
    s, _ = act({**s, "stars": 12}, "buy", T0, option="hat_cap")
    assert s["stars"] == 2 and s["owned"] == ["hat_cap"] and s["wearing"] == {"hat": "hat_cap"}
    with pytest.raises(NotNow, match="already have"):
        act(s, "buy", T0, option="hat_cap")
    s, _ = act(s, "wear", T0, option="hat_cap")   # wearing it again takes it off
    assert s["wearing"] == {}
    with pytest.raises(NotNow, match="do not have"):
        act(s, "wear", T0, option="hat_crown")
    with pytest.raises(NotNow, match="Unknown item"):
        act(s, "buy", T0, option="rocket")


def test_two_new_tricks_a_day_and_known_ones_can_be_shown_again():
    s = pet_care.fresh(T0)
    for trick in ("sit", "spin"):
        s, animation = act(s, "trick", T0, option=trick)
        assert animation == "trick" and s["last"]["learned"]
    with pytest.raises(NotNow, match="2 new tricks a day"):
        act(s, "trick", T0, option="bow")
    s, _ = act(s, "trick", T0 + 20, option="sit")   # a known trick is not a new lesson
    assert "learned" not in s["last"] and public(s, T0 + 20)["tricks"] == ["sit", "spin"]
    s, _ = act(s, "trick", T0 + 24 * 3600, option="bow")
    assert public(s, T0 + 24 * 3600)["taught_today"] == 1
    with pytest.raises(NotNow, match="Unknown trick"):
        act(s, "trick", T0, option="juggle")
    with pytest.raises(NotNow, match="sleeping"):
        act(sleeping(), "trick", T0, option="sit")


def test_walks_find_presents_once_every_half_hour():
    s, animation = act(pet_care.fresh(T0), "outing", T0)
    assert animation == "outing" and s["last"]["place"] in pet_care.PLACES and s["energy"] == 90
    assert s["places"] == [s["last"]["place"]] and "first_walk" in s["milestones"]
    with pytest.raises(NotNow, match="last walk"):
        act(s, "outing", T0 + 10 * MIN)
    finds = {"stars": 0, "item": 0, "nothing": 0}
    for i in range(60):   # a different clock each time: over many walks all three outcomes happen
        walk, _ = act(pet_care.fresh(T0 + i), "outing", T0 + i)
        found = walk["last"]["found"]
        finds["stars" if "stars" in found else "item" if "item" in found else "nothing"] += 1
        if "item" in found:
            assert found["item"] in walk["owned"]
    assert all(finds.values())
    with pytest.raises(NotNow, match="Too tired"):
        act({**pet_care.fresh(T0), "energy": 10.0}, "outing", T0)


def test_growing_up_with_a_choice_of_look():
    s = pet_care.fresh(T0)
    assert public(s, T0)["stage"] == "baby" and public(s, T0)["can_grow"] is None
    with pytest.raises(NotNow, match="nothing to grow"):
        act(s, "grow", T0, option="a")
    s = {**s, "bond": 7}
    assert public(s, T0)["stage"] == "young" and public(s, T0)["can_grow"] == "young"
    with pytest.raises(NotNow, match="Choose a look"):
        act(s, "grow", T0)
    s, animation = act(s, "grow", T0, option="b")
    assert animation == "grow" and public(s, T0)["looks"] == {"young": "b"} and public(s, T0)["can_grow"] is None
    s = {**s, "bond": 30}
    assert public(s, T0)["stage"] == "adult" and public(s, T0)["can_grow"] == "adult"
    s, _ = act(s, "grow", T0, option="a")
    assert {"grew_young", "grew_adult"} <= set(public(s, T0)["milestones"])


def test_the_api_reports_extras_and_unlocks_the_new_achievements(client):
    post = lambda **body: client.post("/api/office/pet/actions", json=body, headers=ADMIN)
    r = post(action="play", game="disc", score=30).json()
    assert r["result"]["stars"] == 3 and r["state"]["stars"] == 3 and r["state"]["best"] == {"disc": 30}
    assert post(action="play", game="disc", score=101).status_code == 422
    assert post(action="trick", option="sit").json()["result"]["learned"]
    assert post(action="trick", option="Sit!").status_code == 422   # options are plain words
    assert post(action="buy", option="hat_cap").status_code == 409   # 3 stars so far, it costs 10
    for _ in range(3):
        post(action="play", game="catch", score=40)
    assert post(action="buy", option="hat_cap").status_code == 200
    assert post(action="buy", option="hat_crown").status_code == 409
    assert post(action="outing").json()["result"]["place"] in pet_care.PLACES
    assert post(action="rest").json()["animation"] == "sleep"
    assert post(action="tuck").json()["state"]["tucked"]
    state = client.get("/api/office/pet", headers=ADMIN).json()
    assert "hat_cap" in state["owned"] and state["tricks"] == ["sit"] and len(state["places"]) == 1


def test_a_rested_pet_wakes_by_itself_at_a_random_time_but_a_tired_one_does_not():
    ends = set()
    for t in range(0, 40):
        s, _ = act(pet_care.fresh(T0 + t * 7), "rest", T0 + t * 7)
        assert 5 * MIN <= s["nap_end"] - (T0 + t * 7) <= 20 * MIN
        ends.add(round(s["nap_end"] - (T0 + t * 7)))
        assert public(s, T0 + t * 7 + 21 * MIN)["asleep"] is False
    assert len(ends) > 10   # not always the same
    tired, _ = act({**pet_care.fresh(T0), "energy": 20.0}, "rest", T0)
    assert tired["nap_end"] is None
    assert public(tired, T0 + 25 * MIN)["asleep"] is True   # it sleeps until it has recovered


def test_only_the_active_pet_gains_experience_from_finished_work_and_each_kind_keeps_its_level():
    assert pet_care.level_of(0) == (1, 0, 100)
    assert pet_care.level_of(100) == (2, 0, 200)
    assert pet_care.level_of(350) == (3, 50, 300)
    s = grant(pet_care.fresh(T0), [("turns", "build", 5)], T0)
    assert public(s, T0)["level"] == 1 and public(s, T0)["levels"] == {}   # no pet in the office yet: nobody learns
    s, _ = act(s, "adopt", T0, option="cat")
    s = grant(s, [("turns", "build", 10), ("tokens", None, 9_000_000)], T0)
    p = public(s, T0)
    assert p["active"] == "cat" and p["level"] == 2 and p["level_up"]["level"] == 2
    assert p["stars"] == 10 and p["level_up"]["stars"] == 10   # a new level gives stars for the shop
    s, _ = act(s, "adopt", T0, option="dog")
    assert public(s, T0)["level"] == 1   # a new pet starts at level 1
    s = grant(s, [("turns", "build", 1)], T0)
    s, _ = act(s, "adopt", T0, option="cat")
    p = public(s, T0)
    assert p["level"] == 2 and p["levels"] == {"cat": 2, "dog": 1}
    with pytest.raises(NotNow):
        act(s, "adopt", T0, option="dragon")
