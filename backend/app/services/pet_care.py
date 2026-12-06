"""How the Office pet feels, and what looking after it does (docs/pet-care-plan.md).

Pure functions on a small dict and a clock in seconds, so time can be tested. Rules: it never gets sick or dies,
mood and fullness never drop below a floor, time away counts for little, and treats only come from finished work.
Only numbers and timestamps are stored.
"""
import random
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
NAP_MIN_S, NAP_MAX_S = 5 * 60, 20 * 60   # a rested pet put to sleep wakes by itself after somewhere in between
MIN_NAP_S = 10 * 60          # a pet sent to rest sleeps at least this long before it wakes up by itself

PET_MOOD, PET_COOLDOWN_S = 3.0, 10
TREAT_MOOD, TREAT_FULLNESS, NOT_HUNGRY = 10.0, 20.0, 90.0
PLAY_MOOD, PLAY_ENERGY = 8.0, 15.0

TREATS_PER_DAY, TREAT_STOCK = 10, 20
TREAT_FACTS = ("turns", "skills", "recovered_429")   # finished work, never tokens
# Levels: only the active pet (the one shown in the office) gains experience, from the agents' finished work. Each kind
# keeps its own experience, so switching back finds it where it was. Never from tokens.
KINDS = ("critter", "cat", "dog", "robot")
XP_FACTS = {"turns": 10, "skills": 4, "recovered_429": 15}
LEVEL_CAP = 30
LEVEL_STARS = 10   # stars for the shop each time the active pet reaches a new level


def level_of(xp: int) -> tuple[int, int, int]:
    """(level, experience into it, experience the level needs): level n needs 100 * n to reach n + 1."""
    level, left = 1, max(0, int(xp))
    while level < LEVEL_CAP and left >= 100 * level:
        left -= 100 * level
        level += 1
    return level, left, 100 * level

ACTIONS = ("pet", "treat", "play", "rest", "wake", "tuck", "milk", "trick", "buy", "wear", "outing", "grow", "adopt")
# The minigames behind Play: same cost and mood for all, only the fun differs. A score earns 1 to 3 stars (cosmetics only).
MAX_SCORE = {"fetch": 3, "hide": 3, "bubbles": 40, "disc": 30, "catch": 40, "memory": 10, "brush": 20}
GAMES = tuple(MAX_SCORE)
FOODS = ("biscuit", "fish", "berry")      # one of them is its favourite, found by trying
LOVED_MOOD = 5.0
TRICKS = ("sit", "spin", "high_five", "roll_over", "bow")
TRICKS_PER_DAY = 2

# Recovering sooner (docs/pet-recovery-plan.md): small boosts with caps, so nothing is worth starting agents for.
TUCK_BOOST, PLANNED_BOOST = 1.5, 1.25
MILK_COST, MILK_ENERGY, MILK_COOLDOWN_S = 2, 25.0, 3600
LULLABY_PER_TURN, LULLABY_CAP = 3.0, 30.0

# Looks only. Prices are in stars, which come from finished games.
ITEMS: dict[str, tuple[str, int]] = {
    "hat_cap": ("hat", 10), "hat_party": ("hat", 15), "hat_crown": ("hat", 25), "hat_wizard": ("hat", 20),
    "hat_chef": ("hat", 12), "hat_halo": ("hat", 30), "hat_flower": ("hat", 12),
    "neck_bow": ("neck", 8), "neck_scarf": ("neck", 12), "neck_bell": ("neck", 8), "neck_tie": ("neck", 10),
    "face_round": ("face", 12), "face_shades": ("face", 20), "face_heart": ("face", 15), "face_star": ("face", 15),
    "toy_duck": ("toy", 10), "toy_plush": ("toy", 15),
}
PLACES = ("park", "beach", "rooftop")
OUTING_COOLDOWN_S, OUTING_ENERGY, OUTING_MIN_ENERGY, OUTING_MOOD = 30 * 60, 10.0, 20.0, 6.0
GROW_DAYS = (("young", 7), ("adult", 30))   # bond days at which it grows up; it starts as a baby


class NotNow(Exception):
    """An action that is not possible right now, with the reason to show."""


def _day(now: float) -> str:
    return datetime.fromtimestamp(now, timezone.utc).date().isoformat()


def fresh(now: float) -> dict:
    return {"mood": 70.0, "energy": MAX, "fullness": 70.0, "bond": 0, "asleep": False, "wake_at": MAX, "slept_at": None, "at": now,
            "treats": 3, "treat_day": _day(now), "treats_today": 0, "bond_day": None, "petted_at": None,
            "favourite": FOODS[int(now) % len(FOODS)]}


def _sleep_rate(s: dict) -> float:
    """Energy per minute while asleep: a tucked in or planned nap recovers faster than a collapse."""
    boost = TUCK_BOOST if s.get("tucked") else PLANNED_BOOST if s.get("planned") else 1.0
    return SLEEP_GAIN_PER_MIN * boost


def _wake(s: dict) -> None:
    s["asleep"], s["tucked"], s["planned"], s["lullaby"] = False, False, False, 0.0
    s["nap_end"] = None


def _nap_length(now: float) -> int:
    """How long a nap lasts when the pet was not worn out: 5 to 20 minutes, picked from the time it lay down (so a fake
    clock in the tests gives the same answer every time)."""
    return NAP_MIN_S + (int(now * 1000) * 2654435761) % (NAP_MAX_S - NAP_MIN_S + 1)


def _mark(s: dict, name: str, now: float) -> None:
    """A moment for the album, kept once."""
    s.setdefault("milestones", {}).setdefault(name, _day(now))


def stage_of(bond: int) -> str:
    stage = "baby"
    for name, days in GROW_DAYS:
        if bond >= days:
            stage = name
    return stage


def _pending_growth(s: dict) -> str | None:
    for name, days in GROW_DAYS:
        if s["bond"] >= days and name not in s.get("looks", {}):
            return name
    return None


def state_at(stored: dict | None, now: float) -> dict:
    """The state with the time since it was last saved applied. A new dict; `stored` is not changed."""
    s = deepcopy(stored) if stored else fresh(now)
    passed = max(0.0, now - s["at"])
    counted = min(passed, DECAY_CAP_S)
    s["mood"] = max(min(s["mood"], FLOOR), s["mood"] - counted / MOOD_DECAY_S)
    s["fullness"] = max(min(s["fullness"], FLOOR), s["fullness"] - counted / FULLNESS_DECAY_S)
    gain = (_sleep_rate(s) if s["asleep"] else AWAKE_GAIN_PER_MIN) * passed / 60
    s["energy"] = min(MAX, s["energy"] + gain)
    if s["asleep"] and s["energy"] >= s["wake_at"] and now - (s.get("slept_at") or 0) >= MIN_NAP_S:
        _wake(s)
    elif s["asleep"] and s.get("nap_end") and now >= s["nap_end"]:
        _wake(s)   # it was not worn out, so it gets up whenever it feels like it
    s.setdefault("favourite", FOODS[int(s["at"]) % len(FOODS)])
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
    by_energy = (s["wake_at"] - s["energy"]) / _sleep_rate(s) * 60
    by_nap = MIN_NAP_S - (s["at"] - (s.get("slept_at") or 0))
    left = max(0, round(max(by_energy, by_nap)))
    return min(left, max(0, round(s["nap_end"] - s["at"]))) if s.get("nap_end") else left


def public(stored: dict | None, now: float) -> dict:
    s = state_at(stored, now)
    can_wake = s["asleep"] and s["energy"] >= WAKE_AFTER_EXHAUSTED
    tried = list(s.get("foods_tried", []))
    return {"mood": round(s["mood"]), "energy": round(s["energy"]), "fullness": round(s["fullness"]), "bond": s["bond"],
            "asleep": s["asleep"], "status": status(s), "wakes_in_s": wakes_in(s), "can_wake": can_wake,
            "treats": s["treats"], "treats_today": s["treats_today"], "treats_per_day": TREATS_PER_DAY,
            "treat_stock": TREAT_STOCK, "games": list(s.get("games", [])),
            "tucked": bool(s.get("tucked")), "lullaby": round(s.get("lullaby", 0.0)),
            "milk_in_s": max(0, round(MILK_COOLDOWN_S - (now - s["milk_at"]))) if s.get("milk_at") else 0,
            "foods_tried": tried, "favourite": s["favourite"] if s["favourite"] in tried else None,
            "stars": s.get("stars", 0), "best": dict(s.get("best", {})), "tricks": list(s.get("tricks", [])),
            "taught_today": s.get("taught_today", 0) if s.get("teach_day") == _day(now) else 0, "tricks_per_day": TRICKS_PER_DAY,
            "owned": list(s.get("owned", [])), "wearing": dict(s.get("wearing", {})),
            "prices": {item: price for item, (_slot, price) in ITEMS.items()},
            "outing_in_s": max(0, round(OUTING_COOLDOWN_S - (now - s["outing_at"]))) if s.get("outing_at") else 0,
            "places": list(s.get("places", [])), "stage": stage_of(s["bond"]), "looks": dict(s.get("looks", {})),
            "can_grow": _pending_growth(s), "milestones": dict(s.get("milestones", {})),
            "cheer": s.get("cheer"), **_levels(s)}


def _levels(s: dict) -> dict:
    xp = dict(s.get("xp", {}))
    active = s.get("active")
    level, into, need = level_of(xp.get(active, 0)) if active else (1, 0, 100)
    return {"active": active, "level": level, "level_xp": into, "level_need": need,
            "levels": {kind: level_of(points)[0] for kind, points in xp.items()}, "level_up": s.get("level_up")}


def _stars_for(game: str, score: int) -> int:
    top = MAX_SCORE[game]
    return 1 + (score >= 0.4 * top) + (score >= 0.75 * top)


def act(stored: dict | None, action: str, now: float, game: str | None = None, score: int | None = None,
        option: str | None = None) -> tuple[dict, str]:
    """Applies one action. Returns the new state and the animation to play; raises NotNow with the reason.
    `game` says which minigame a finished play round was, and `score` how well it went (stars, best score).
    `option` is the food, the trick, the item or the look, depending on the action. What happened beyond the animation
    (stars earned, a present found, a favourite food) is left in s["last"] for the API to report."""
    s = state_at(stored, now)
    s["last"] = {}
    if action == "pet":
        animation = "pet_sleep" if s["asleep"] else "pet"
        if s["petted_at"] is None or now - s["petted_at"] >= PET_COOLDOWN_S:
            s["mood"] = min(MAX, s["mood"] + PET_MOOD)
            s["petted_at"] = now
    elif action == "treat":
        if s["asleep"]:
            raise NotNow("It is sleeping.")
        if option is not None and option not in FOODS:
            raise NotNow("Unknown treat.")
        if s["treats"] <= 0:
            raise NotNow("No treats yet: they come from finished work.")
        if s["fullness"] > NOT_HUNGRY:
            return s, "refuse"   # not hungry: the treat is kept
        s["treats"] -= 1
        s["fullness"] = min(MAX, s["fullness"] + TREAT_FULLNESS)
        s["mood"] = min(MAX, s["mood"] + TREAT_MOOD)
        if option:
            if option not in s.setdefault("foods_tried", []):
                s["foods_tried"].append(option)
            if option == s["favourite"]:
                s["mood"] = min(MAX, s["mood"] + LOVED_MOOD)
                s["last"]["loved"] = True
        animation = "treat"
    elif action == "play":
        if s["asleep"]:
            raise NotNow("It is sleeping.")
        if game is not None and game not in GAMES:
            raise NotNow("Unknown game.")
        if game and game not in s.setdefault("games", []):
            s["games"].append(game)
        if game:
            points = max(0, min(int(score or 0), MAX_SCORE[game]))
            earned = _stars_for(game, points) if score is not None else 1
            s["stars"] = s.get("stars", 0) + earned
            before = s.setdefault("best", {}).get(game, 0)
            if points > before:
                s["best"][game] = points
                if game == "disc" and before > 0:
                    s["last"]["high"] = True
            s["last"]["stars"] = earned
        animation = "play_tired" if s["energy"] < TIRED else "play"
        s["energy"] = max(0.0, s["energy"] - PLAY_ENERGY)
        s["mood"] = min(MAX, s["mood"] + PLAY_MOOD)
        if s["energy"] <= 0:
            s["asleep"], s["wake_at"], s["slept_at"] = True, WAKE_AFTER_EXHAUSTED, now
            s["tucked"], s["planned"], s["lullaby"], s["nap_end"] = False, False, 0.0, None
            animation = "exhausted"
    elif action == "rest":
        if s["asleep"]:
            raise NotNow("It is already sleeping.")
        s["asleep"], s["wake_at"], s["slept_at"] = True, MAX, now
        s["tucked"], s["planned"], s["lullaby"] = False, True, 0.0   # a planned nap recovers a little faster
        s["nap_end"] = now + _nap_length(now) if s["energy"] >= TIRED else None   # a tired one sleeps until it has recovered
        animation = "sleep"
    elif action == "wake":
        if not s["asleep"]:
            raise NotNow("It is already awake.")
        if s["energy"] < WAKE_AFTER_EXHAUSTED:
            raise NotNow(f"Too tired to wake up yet. It will wake up on its own in about "
                         f"{max(1, round((WAKE_AFTER_EXHAUSTED - s['energy']) / _sleep_rate(s)))} min.")
        _wake(s)
        animation = "wake"
    elif action == "tuck":
        if not s["asleep"]:
            raise NotNow("Only a sleeping pet can be tucked in.")
        if s.get("tucked"):
            raise NotNow("It is already tucked in.")
        s["tucked"] = True
        s["mood"] = min(MAX, s["mood"] + 2)
        animation = "tuck"
    elif action == "milk":
        if not s["asleep"]:
            raise NotNow("Warm milk is for a sleeping pet.")
        if s["treats"] < MILK_COST:
            raise NotNow(f"Warm milk costs {MILK_COST} treats: they come from finished work.")
        if s.get("milk_at") and now - s["milk_at"] < MILK_COOLDOWN_S:
            raise NotNow(f"It had warm milk lately. Again in about {max(1, round((MILK_COOLDOWN_S - (now - s['milk_at'])) / 60))} min.")
        s["treats"] -= MILK_COST
        s["milk_at"] = now
        s["energy"] = min(MAX, s["energy"] + MILK_ENERGY)
        if s["energy"] >= WAKE_AFTER_EXHAUSTED:
            _wake(s)
            s["last"]["woke"] = True
        animation = "milk"
    elif action == "trick":
        if s["asleep"]:
            raise NotNow("It is sleeping.")
        if option not in TRICKS:
            raise NotNow("Unknown trick.")
        known = s.setdefault("tricks", [])
        if option in known:   # showing off a known trick is petting: same small mood bonus and cooldown
            if s["petted_at"] is None or now - s["petted_at"] >= PET_COOLDOWN_S:
                s["mood"] = min(MAX, s["mood"] + PET_MOOD)
                s["petted_at"] = now
        else:
            if s.get("teach_day") != _day(now):
                s["teach_day"], s["taught_today"] = _day(now), 0
            if s["taught_today"] >= TRICKS_PER_DAY:
                raise NotNow(f"It has learned enough for today: {TRICKS_PER_DAY} new tricks a day.")
            known.append(option)
            s["taught_today"] += 1
            s["mood"] = min(MAX, s["mood"] + 4)
            s["last"]["learned"] = True
            _mark(s, "first_trick", now)
        animation = "trick"
    elif action == "buy":
        if option not in ITEMS:
            raise NotNow("Unknown item.")
        if option in s.setdefault("owned", []):
            raise NotNow("You already have it.")
        price = ITEMS[option][1]
        if s.get("stars", 0) < price:
            raise NotNow(f"Not enough stars: it costs {price}. Finished games earn stars.")
        s["stars"] -= price
        s["owned"].append(option)
        s.setdefault("wearing", {})[ITEMS[option][0]] = option
        _mark(s, "first_accessory", now)
        animation = "pet"
    elif action == "wear":
        if option not in ITEMS or option not in s.get("owned", []):
            raise NotNow("You do not have that.")
        worn = s.setdefault("wearing", {})
        slot = ITEMS[option][0]
        if worn.get(slot) == option:
            del worn[slot]
        else:
            worn[slot] = option
        animation = "pet"
    elif action == "outing":
        if s["asleep"]:
            raise NotNow("It is sleeping.")
        if s["energy"] < OUTING_MIN_ENERGY:
            raise NotNow("Too tired for a walk. Let it rest first.")
        if s.get("outing_at") and now - s["outing_at"] < OUTING_COOLDOWN_S:
            raise NotNow(f"It is resting from its last walk. Again in about {max(1, round((OUTING_COOLDOWN_S - (now - s['outing_at'])) / 60))} min.")
        rng = random.Random(int(now))
        place = rng.choice(PLACES)
        roll = rng.random()
        unowned = [item for item in ITEMS if item not in s.setdefault("owned", [])]
        found: dict = {}
        if roll < 0.45:
            found = {"stars": rng.randint(3, 6)}
            s["stars"] = s.get("stars", 0) + found["stars"]
        elif roll < 0.7 and unowned:
            found = {"item": rng.choice(unowned)}
            s["owned"].append(found["item"])
        if found:
            _mark(s, "first_present", now)
        s["outing_at"] = now
        s["energy"] = max(0.0, s["energy"] - OUTING_ENERGY)
        s["mood"] = min(MAX, s["mood"] + OUTING_MOOD)
        if place not in s.setdefault("places", []):
            s["places"].append(place)
        _mark(s, "first_walk", now)
        s["last"].update({"place": place, "found": found})
        animation = "outing"
    elif action == "grow":
        stage = _pending_growth(s)
        if stage is None:
            raise NotNow("It has nothing to grow into yet.")
        if option not in ("a", "b"):
            raise NotNow("Choose a look.")
        s.setdefault("looks", {})[stage] = option
        _mark(s, f"grew_{stage}", now)
        s["last"]["stage"] = stage
        animation = "grow"
    elif action == "adopt":   # the pet shown in the office: the one that gains experience
        if option not in KINDS:
            raise NotNow("Unknown kind of pet.")
        s["active"] = option
        s.setdefault("xp", {}).setdefault(option, 0)
        animation = "pet"
    else:
        raise NotNow("Unknown action.")
    if s["bond_day"] != _day(now):   # one point for each day it was looked after
        s["bond"], s["bond_day"] = s["bond"] + 1, _day(now)
    return s, animation


def grant(stored: dict | None, facts: list[tuple], now: float) -> dict | None:
    """Treats from finished work, with a daily cap and a full stock; a lullaby while it sleeps; a cheer for the window to
    show. Counts only, never tokens. None when nothing changes."""
    earned = sum(amount for counter, _agent, amount in facts if counter in TREAT_FACTS)
    turns = sum(amount for counter, _agent, amount in facts if counter == "turns")
    recovered = any(counter == "recovered_429" for counter, _agent, _amount in facts)
    if not earned and not turns and not recovered and not any(counter in XP_FACTS for counter, _a, _n in facts):
        return None
    s = state_at(stored, now)
    changed = False
    added = max(0, min(earned, TREATS_PER_DAY - s["treats_today"], TREAT_STOCK - s["treats"]))
    if added:
        s["treats"] += added
        s["treats_today"] += added
        changed = True
    if s["asleep"] and turns:   # the team's work is a lullaby, up to a cap for each nap
        lullaby = max(0.0, min(LULLABY_PER_TURN * turns, LULLABY_CAP - s.get("lullaby", 0.0), MAX - s["energy"]))
        if lullaby:
            s["energy"] += lullaby
            s["lullaby"] = s.get("lullaby", 0.0) + lullaby
            changed = True
    if turns or recovered:
        s["cheer"] = {"kind": "recovered" if recovered else "done", "at": now}
        changed = True
    gained = sum(XP_FACTS.get(counter, 0) * amount for counter, _agent, amount in facts)
    active = s.get("active")
    if gained and active:   # only the pet in the office learns from the work
        xp = s.setdefault("xp", {})
        before = level_of(xp.get(active, 0))[0]
        xp[active] = xp.get(active, 0) + gained
        after = level_of(xp[active])[0]
        if after > before:
            stars = LEVEL_STARS * (after - before)
            s["stars"] = s.get("stars", 0) + stars
            s["level_up"] = {"kind": active, "level": after, "stars": stars, "at": now}
        changed = True
    return s if changed else None
