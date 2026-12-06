"""Progress of the Office: counters and the achievements they unlock.

Only counts are stored, per day and per agent name. Never prompts, paths, messages, models or session ids.
Experience-like rewards come from work done, never from tokens, so nothing here pushes anyone to spend quota.
"""
from copy import deepcopy
from datetime import datetime, timedelta

KEEP_DAYS = 60
MAX_AGENTS = 100
MAX_TOOLS = 40      # distinct tool names counted per day

# Experience of an agent, from its counters. Tokens, errors and permission requests give none.
XP = {"tools": 1, "skills": 3, "subagents": 2, "turns": 5}

# (id, title, description, counter, scope, goal). Scope "day" is the best single day (UTC) that is kept.
ACHIEVEMENTS = [
    ("first_tool", "First steps", "Use a tool", "tools", "total", 1),
    ("busy_day", "Busy day", "100 tools in one day (UTC)", "tools", "day", 100),
    ("toolsmith", "Toolsmith", "1,000 tools", "tools", "total", 1000),
    ("first_skill", "Quick study", "Use a skill", "skills", "total", 1),
    ("skilled", "Well read", "Use skills 50 times", "skills", "total", 50),
    ("first_sub", "Delegator", "First subagent", "subagents", "total", 1),
    ("manager", "Middle manager", "25 subagents", "subagents", "total", 25),
    ("finisher", "Finisher", "Finish 10 turns", "turns", "total", 10),
    ("marathon", "Marathon", "Finish 250 turns", "turns", "total", 250),
    ("survivor", "Survived a 429", "Finish a turn that was rate limited", "recovered_429", "total", 1),
    ("gatekeeper", "Gatekeeper", "25 permission requests", "permissions", "total", 25),
    ("full_house", "Full house", "3 sessions working at once", "peak", "total", 3),
    ("cast", "Full cast", "5 different agents finish a turn", "agents", "total", 5),
    ("first_treat", "Treat time", "Give your pet a treat", "pet_treats", "total", 1),
    ("playmate", "Playmate", "Play with your pet 10 times in one day (UTC)", "pet_plays", "day", 10),
    ("game_night", "Game night", "Play three different games with your pet", "pet_game_kinds", "total", 3),
    ("sweet_dreams", "Sweet dreams", "Tuck your pet in 10 times", "pet_tucks", "total", 10),
    ("trick_master", "Trick master", "Teach your pet 5 tricks", "pet_tricks", "total", 5),
    ("fashionista", "Fashionista", "Collect 5 accessories", "pet_owned", "total", 5),
    ("explorer", "Explorer", "Take your pet to every place", "pet_places", "total", 3),
    ("high_score", "High score", "Beat your best disc score 3 times", "pet_highs", "total", 3),
    ("grown_up", "Grown up", "Watch your pet grow up twice", "pet_grown", "total", 2),
    ("caring_week", "Caring week", "Look after your pet on 7 days", "pet_bond", "total", 7),
    ("best_friends", "Best friends", "Look after your pet on 30 days", "pet_bond", "total", 30),
]
MAX_COUNTERS = ("peak", "pet_bond", "pet_game_kinds", "pet_tricks", "pet_owned", "pet_places", "pet_grown")   # the highest value is kept, not a sum


def _fresh(now: datetime) -> dict:
    return {"since": now.date().isoformat(), "totals": {}, "days": {}, "agents": {}, "unlocked": {}}


def _best(data: dict, counter: str, scope: str) -> int:
    if counter == "agents":
        return sum(1 for counts in data["agents"].values() if counts.get("turns"))
    if scope == "day":
        return max((day.get(counter, 0) for day in data["days"].values()), default=0)
    return data["totals"].get(counter, 0)


def level_of(counts: dict) -> dict:
    """Level n starts at 25·n·(n-1) experience: 0, 50, 150, 300, 500, 750..."""
    xp = sum(counts.get(counter, 0) * value for counter, value in XP.items())
    level = 1
    while 25 * (level + 1) * level <= xp:
        level += 1
    return {"xp": xp, "level": level, "floor": 25 * level * (level - 1), "next": 25 * (level + 1) * level}


def apply(stored: dict | None, facts: list[tuple], now: datetime) -> dict:
    """New progress after `facts`: (counter, agent name or None, amount). "peak" keeps the highest value and
    "tool:<name>" counts how often each tool is used, per day, for the weekly summary."""
    data = deepcopy(stored) if stored else _fresh(now)   # a new object, so that the change is saved
    day = data["days"].setdefault(now.date().isoformat(), {})
    for counter, agent, amount in facts:
        if counter in MAX_COUNTERS:
            data["totals"][counter] = max(data["totals"].get(counter, 0), amount)
            continue
        if counter.startswith("tool:"):
            names, name = day.setdefault("names", {}), counter.removeprefix("tool:")
            if name in names or len(names) < MAX_TOOLS:
                names[name] = names.get(name, 0) + amount
            continue
        buckets = [data["totals"], day]
        if agent and (agent in data["agents"] or len(data["agents"]) < MAX_AGENTS):
            buckets.append(data["agents"].setdefault(agent, {}))
            buckets.append(day.setdefault("by", {}).setdefault(agent, {}))
        for bucket in buckets:
            bucket[counter] = bucket.get(counter, 0) + amount
    for key, *_, counter, scope, goal in ACHIEVEMENTS:
        if key not in data["unlocked"] and _best(data, counter, scope) >= goal:
            data["unlocked"][key] = now.isoformat(timespec="seconds")
    data["days"] = dict(sorted(data["days"].items())[-KEEP_DAYS:])
    return data


def week(stored: dict | None, now: datetime) -> dict:
    """The last 7 days (UTC), today included."""
    first = (now - timedelta(days=6)).date().isoformat()
    days = [day for date, day in (stored["days"] if stored else {}).items() if date >= first]
    agents: dict[str, dict] = {}
    tools: dict[str, int] = {}
    for day in days:
        for name, counts in day.get("by", {}).items():
            mine = agents.setdefault(name, {"xp": 0, **{counter: 0 for counter in XP}, "active_days": 0})
            mine["xp"] += level_of(counts)["xp"]
            for counter in XP:
                mine[counter] += counts.get(counter, 0)
            mine["active_days"] += any(counts.get(counter) for counter in XP)
        for name, count in day.get("names", {}).items():
            tools[name] = tools.get(name, 0) + count
    new = {key for key, when in (stored["unlocked"] if stored else {}).items() if when[:10] >= first}
    return {"from": first, "to": now.date().isoformat(),
            **{counter: sum(day.get(counter, 0) for day in days) for counter in XP},
            "active_days": sum(1 for day in days if any(day.get(counter) for counter in XP)),
            "agents": [{"agent": n, **mine} for n, mine in sorted(agents.items(), key=lambda i: (-i[1]["xp"], i[0])) if mine["xp"]],
            "favourites": [{"tool": n, "count": c} for n, c in sorted(tools.items(), key=lambda i: (-i[1], i[0]))[:10]],
            "achievements": [title for key, title, *_ in ACHIEVEMENTS if key in new]}


def public(stored: dict | None, now: datetime) -> dict:
    achievements = []
    for key, title, description, counter, scope, goal in ACHIEVEMENTS:
        unlocked = stored["unlocked"].get(key) if stored else None
        value = goal if unlocked else min(goal, _best(stored, counter, scope)) if stored else 0
        achievements.append({"id": key, "title": title, "description": description, "goal": goal,
                             "value": value, "unlocked_at": unlocked})
    agents = [{"agent": name, **level_of(counts)} for name, counts in (stored["agents"] if stored else {}).items()]
    agents.sort(key=lambda a: (-a["xp"], a["agent"]))
    return {"since": stored["since"] if stored else None, "achievements": achievements, "agents": agents,
            "week": week(stored, now)}
