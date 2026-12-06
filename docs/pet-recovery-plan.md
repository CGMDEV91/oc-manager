# Office pet: recovering faster (plan, built)

Status: built as part of ADR-037 (tuck in, warm milk, lullaby, planned nap).

## Context

When the pet is exhausted it sleeps about 30 minutes before it can be woken up. That is part of the game, but it feels
long. The user asked for ways to make it recover sooner, through agents or through something the user does.

The existing rules still apply:

- Nothing may push anyone to spend quota.
- Treats and rewards come from finished work, never from tokens.
- It never gets sick and nothing bad happens if you are away.

So every boost has a small cap, and a looping agent earns nothing extra.

## Ways to recover sooner

| Boost | What you do | Effect | Limit |
|---|---|---|---|
| **Tuck in** | Press **Tuck in** while it sleeps: a blanket appears over it | It recovers 1.5 times faster for the rest of that nap | Once per nap |
| **Warm milk** | Give a warm milk, paid with 2 treats | +25 energy, and it wakes up if that reaches 60 | Once an hour |
| **Lullaby from the team** | Nothing: your agents keep working while it sleeps | Each finished turn adds +3 energy, and a music note floats over it | At most +30 per nap |
| **Planned nap** | Press **Rest** before it is exhausted | It recovers 1.25 times faster than after collapsing | Always |

With every boost, an exhausted pet would be awake in about 8 to 12 minutes instead of 30. Without any boost, it stays
at 30 minutes as today.

- **Agents never decide on their own.** The lullaby counts the same "finished turn" facts that already give treats. It
  never counts tokens, tools or retries.
- **No reason to start agents.** The cap of +30 per nap and the existing limit of 10 treats a day mean there is no
  point in starting agents just to wake it up.

## Server

- In `pet_care.py`, add these fields: `tucked` (bool), `milk_at` (timestamp) and `lullaby` (energy given in this nap).
  They reset when it wakes up.
- New actions `tuck` and `milk` in `act()`. Each returns a reason when it is not possible: it is awake, it was already
  tucked in, there are not enough treats, or it had milk less than an hour ago.
- `state_at()` uses the sleep gain times 1.5 when tucked in, and times 1.25 after Rest.
- `grant()` also gives the lullaby energy from `turns` while the pet sleeps, with the cap.
- `public()` adds `tucked`, `milk_in_s` and `lullaby`, so the window can show what is speeding it up.
- New tests use a fake clock to cover each boost, the caps and the reset on waking.

## Care window

- While it sleeps, the footer shows **Pet**, **Tuck in**, **Warm milk (2 treats)** and **Wake up**. A disabled button
  says why.
- New animations:
  - **Tuck in:** a blanket falls over it and it snuggles.
  - **Warm milk:** it half wakes, laps the milk, and the energy bar fills up.
  - **Lullaby:** music notes float over it when agents finish turns.
- The hint line reads, for example: "Sleeping, awake in about 11 min (tucked in, 2 lullabies)."
- The Office demo gets the same buttons through the practice pet.

## Achievement

**Sweet dreams:** tuck it in 10 times.

## Phases

1. Server rules, API and tests.
2. Buttons, animations and the hint in the care window, plus the demo.
3. Help, docs, screenshots and the install update.
