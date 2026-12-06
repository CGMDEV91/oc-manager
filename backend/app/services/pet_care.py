"""How the Office pet feels, and what looking after it does (docs/pet-care-plan.md).

Pure functions on a small dict and a clock in seconds, so time can be tested. Rules: it never gets sick or dies,
mood and fullness never drop below a floor, time away counts for little, and treats only come from finished work.
Only numbers and timestamps are stored.
"""
from copy import deepcopy
from datetime import datetime, timezone

MAX = 100.0
FLOOR = 25.0                 # mood and fullness never go lower: at worst it looks bored or hungry
DECAY_CAP_S = 2 * 3600       # time away counts at most this much decay
MOOD_DECAY_S = 600           # 1 point every 10 min
FULLNESS_DECAY_S = 900       # 1 point every 15 min
SLEEP_GAIN_PER_MIN = 2.0
AWAKE_GAIN_PER_MIN = 0.5
WAKE_AFTER_EXHAUSTED = 60.0  # an exhausted pet sleeps until this much energy (about 30 min from 0)
TIRED = 30.0
MIN_NAP_S = 10 * 60          # a pet sent to rest sleeps at least this long before it wakes up by itself

PET_MOOD, PET_COOLDOWN_S = 3.0, 10
TREAT_MOOD, TREAT_FULLNESS, NOT_HUNGRY = 10.0, 20.0, 90.0
PLAY_MOOD, PLAY_ENERGY = 8.0, 15.0

TREATS_PER_DAY, TREAT_STOCK = 10, 20
TREAT_FACTS = ("turns", "skills", "recovered_429")   # finished work, never tokens

ACTIONS = ("pet", "treat", "play", "rest", "wake")
GAMES = ("fetch", "hide", "bubbles")   # the minigames behind Play: same cost and reward, only the fun differs


class NotNow(Exception):
    """An action that is not possible right now, with the reason to show."""


def _day(now: float) -> str:
    return datetime.fromtimestamp(now, timezone.utc).date().isoformat()


def fresh(now: float) -> dict:
    return {"mood": 70.0, "energy": MAX, "fullness": 70.0, "bond": 0, "asleep": False, "wake_at": MAX, "slept_at": None, "at": now,
            "treats": 3, "treat_day": _day(now), "treats_today": 0, "bond_day": None, "petted_at": None}


def state_at(stored: dict | None, now: float) -> dict:
    """The state with the time since it was last saved applied. A new dict; `stored` is not changed."""
    s = deepcopy(stored) if stored else fresh(now)
    passed = max(0.0, now - s["at"])
    counted = min(passed, DECAY_CAP_S)
    s["mood"] = max(min(s["mood"], FLOOR), s["mood"] - counted / MOOD_DECAY_S)
    s["fullness"] = max(min(s["fullness"], FLOOR), s["fullness"] - counted / FULLNESS_DECAY_S)
    gain = (SLEEP_GAIN_PER_MIN if s["asleep"] else AWAKE_GAIN_PER_MIN) * passed / 60
    s["energy"] = min(MAX, s["energy"] + gain)
    if s["asleep"] and s["energy"] >= s["wake_at"] and now - (s.get("slept_at") or 0) >= MIN_NAP_S:
        s["asleep"] = False
    if s["treat_day"] != _day(now):
        s["treat_day"], s["treats_today"] = _day(now), 0
    s["at"] = now
    return s


def status(s: dict) -> str:
    if s["asleep"]:
        return "sleeping"
    if s["energy"] < TIRED:
        return "tired"
    if s["fullness"] < 40:
        return "hungry"
    if s["mood"] < 40:
        return "bored"
    if s["mood"] >= 75 and s["fullness"] >= 60:
        return "happy"
    return "content"


def wakes_in(s: dict) -> int | None:
    """Seconds until a sleeping pet wakes up on its own."""
    if not s["asleep"]:
        return None
    by_energy = (s["wake_at"] - s["energy"]) / SLEEP_GAIN_PER_MIN * 60
    by_nap = MIN_NAP_S - (s["at"] - (s.get("slept_at") or 0))
    return max(0, round(max(by_energy, by_nap)))


def public(stored: dict | None, now: float) -> dict:
    s = state_at(stored, now)
    can_wake = s["asleep"] and s["energy"] >= WAKE_AFTER_EXHAUSTED
    return {"mood": round(s["mood"]), "energy": round(s["energy"]), "fullness": round(s["fullness"]), "bond": s["bond"],
            "asleep": s["asleep"], "status": status(s), "wakes_in_s": wakes_in(s), "can_wake": can_wake,
            "treats": s["treats"], "treats_today": s["treats_today"], "treats_per_day": TREATS_PER_DAY,
            "treat_stock": TREAT_STOCK, "games": list(s.get("games", []))}


def act(stored: dict | None, action: str, now: float, game: str | None = None) -> tuple[dict, str]:
    """Applies one action. Returns the new state and the animation to play; raises NotNow with the reason.
    `game` says which minigame a finished play round was, so the pet remembers which ones it has played."""
    s = state_at(stored, now)
    if action == "pet":
        animation = "pet_sleep" if s["asleep"] else "pet"
        if s["petted_at"] is None or now - s["petted_at"] >= PET_COOLDOWN_S:
            s["mood"] = min(MAX, s["mood"] + PET_MOOD)
            s["petted_at"] = now
    elif action == "treat":
        if s["asleep"]:
            raise NotNow("It is sleeping.")
        if s["treats"] <= 0:
            raise NotNow("No treats yet: they come from finished work.")
        if s["fullness"] > NOT_HUNGRY:
            return s, "refuse"   # not hungry: the treat is kept
        s["treats"] -= 1
        s["fullness"] = min(MAX, s["fullness"] + TREAT_FULLNESS)
        s["mood"] = min(MAX, s["mood"] + TREAT_MOOD)
        animation = "treat"
    elif action == "play":
        if s["asleep"]:
            raise NotNow("It is sleeping.")
        if game is not None and game not in GAMES:
            raise NotNow("Unknown game.")
        if game and game not in s.setdefault("games", []):
            s["games"].append(game)
        animation = "play_tired" if s["energy"] < TIRED else "play"
        s["energy"] = max(0.0, s["energy"] - PLAY_ENERGY)
        s["mood"] = min(MAX, s["mood"] + PLAY_MOOD)
        if s["energy"] <= 0:
            s["asleep"], s["wake_at"], s["slept_at"] = True, WAKE_AFTER_EXHAUSTED, now
            animation = "exhausted"
    elif action == "rest":
        if s["asleep"]:
            raise NotNow("It is already sleeping.")
        s["asleep"], s["wake_at"], s["slept_at"] = True, MAX, now
        animation = "sleep"
    elif action == "wake":
        if not s["asleep"]:
            raise NotNow("It is already awake.")
        if s["energy"] < WAKE_AFTER_EXHAUSTED:
            raise NotNow(f"Too tired to wake up yet. It will wake up on its own in about "
                         f"{max(1, round((WAKE_AFTER_EXHAUSTED - s['energy']) / SLEEP_GAIN_PER_MIN))} min.")
        s["asleep"] = False
        animation = "wake"
    else:
        raise NotNow("Unknown action.")
    if s["bond_day"] != _day(now):   # one point for each day it was looked after
        s["bond"], s["bond_day"] = s["bond"] + 1, _day(now)
    return s, animation


def grant(stored: dict | None, facts: list[tuple], now: float) -> dict | None:
    """Treats from finished work, with a daily cap and a full stock. None when nothing changes."""
    earned = sum(amount for counter, _agent, amount in facts if counter in TREAT_FACTS)
    if not earned:
        return None
    s = state_at(stored, now)
    added = max(0, min(earned, TREATS_PER_DAY - s["treats_today"], TREAT_STOCK - s["treats"]))
    if not added:
        return None
    s["treats"] += added
    s["treats_today"] += added
    return s
