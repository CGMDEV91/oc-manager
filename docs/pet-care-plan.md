# Office pet: looking after it (plan)

Status: built (ADR-035, ADR-036, ADR-037). The Office room keeps its 12x9 sprites; the care window has its own 320x200 art. Every phase ends
with tests, screenshots and a stop for review.

## What exists today

- `pet.ts`: the pet walks between free tiles, sleeps when nobody works, cheers when a turn finishes, visits an agent
  that waits for permission. A click shows hearts (`love()`).
- `petArt.ts`: four species (critter, cat, dog, robot), four frames each: sit, walk, sleep, cheer.
- Prefs on the server: on or off, species and name. Nothing about how the pet feels is stored.
- `office_hub.py` already turns events into facts (`turns`, `skills`, `recovered_429`) that `office_progress.py`
  saves. Treats can come from the same facts.

## Rules

- It never gets sick, never dies, never sends notifications and never makes you feel guilty. At its lowest it just
  looks sad or hungry. It can be switched off like today.
- Treats are earned by finished work, never by tokens, and never sold.
- Only counts and timestamps are stored. Nothing about prompts, code or files.
- "Calm office" and reduced motion: still frames and a short text instead of animations.
- 100% original art, no new dependencies.

## The bars

Four values, shown in the popup as bars with a number and an icon.

| Bar | Range | Goes up | Goes down |
|---|---|---|---|
| **Mood** | 0 to 100 | petting +3 (at most once every 10 s), a treat +10, a play round +8 | 1 point every 10 min |
| **Energy** | 0 to 100 | sleeping: +2 per minute | a play round -15 |
| **Fullness** | 0 to 100 | a treat +20 | 1 point every 15 min |
| **Bond** | grows only | each day with at least one action, +1 | never |

On top of the bars, one **status** sums them up with a face and a word: Happy, Content, Bored, Hungry, Tired,
Sleeping. That is the "health" view: one glance says how it is.

Limits so it never becomes a chore:

- Mood and fullness never go below **25**: at worst it looks bored or hungry.
- Time away counts **at most 2 hours** of decay. After a week away it is a little hungry, not miserable.
- Energy recovers in real time even while the dashboard is closed, so a tired pet is rested when you come back.

## Tiredness and sleep

- Each play round costs 15 energy. Below 30 it plays slower, with a sweat drop, and says it is tired.
- At **0 energy** it yawns, lies down and falls asleep. It sleeps until energy is back to **60**, which takes about
  30 minutes. The popup shows "Sleeping, awake in about 23 min".
- While asleep: Play and Treat are disabled with the reason shown. Petting is allowed: it smiles in its sleep and
  does not wake up.
- **Rest** puts it to sleep before it is exhausted. **Wake up** is offered once energy is above 60.
- While it sleeps in the popup, it also sleeps in the Office room.

## Treats

- Earned from work facts, on the server: a finished turn 1 treat, a skill used 1, a recovered 429 1.
- At most **10 treats a day** and **20 in stock**, so a looping agent earns nothing extra.
- With fullness above 90 it refuses the treat politely (turns its head), and the treat is not used.

## The popup

A click on the pet in the Office opens a window (the app's `Modal`: fixed header and buttons, only the middle scrolls
if needed).

- **Top**: name, species and the status face and word.
- **Middle**: a small stage, about 6 times the room size, with the pet animated in front of a simple background of
  the current room colours.
- **Bars**: Mood, Energy, Fullness, Bond, each with its number.
- **Buttons**: Pet, Give treat (with the stock count), Play, Rest or Wake up. A disabled button says why
  ("Sleeping", "Too tired", "Not hungry", "No treats: they come from finished work").
- Keyboard: every action is a button, Escape closes.

Petting also works directly in the stage: moving the mouse over the pet strokes it.

## Animations

New frames per species, in the same 12x9 grid format, so all four species get every action. Each action plays a short
sequence (1 to 3 seconds) and then returns to idle in the popup.

| Action or state | Sequence |
|---|---|
| Idle | breathing (2 frames), blinks, looks around |
| Pet | leans into the hand, eyes closed in a smile, hearts rise |
| Treat | the treat falls, it jumps to catch it, chews (3 frames), sparkles |
| Treat refused | turns its head, small "..." balloon |
| Play | a ball bounces, it chases it left and right, jumps |
| Play while tired | the same, slower, with a sweat drop and panting |
| Exhausted | yawns, wobbles, lies down, falls asleep |
| Sleeping | breathing, "Z" rising, a smile when petted |
| Wake up | stretches, shakes, blinks |
| Bored (low mood) | sits looking down, sighs |
| Hungry (low fullness) | looks around for food, tummy rumble lines |
| Happy (high mood) | little hops between idles |

Extras drawn with the same pixel rules: a hand, a treat, a ball, hearts, a sweat drop, Z letters, sparkles.

## In the Office room

The room pet follows the same state:

- Sleeping when exhausted or after Rest, wherever it is.
- Walks slower when tired, hops more when happy, sits by the door when bored.
- Still cheers finished turns and visits agents that wait for permission, as today.
- A click opens the popup instead of only showing hearts.

## Server

- A pure module `pet_care.py`: `state_at(stored, now)` applies time (decay, sleep recovery, the 2 hour cap and the
  floors), `act(stored, action, now)` applies an action or returns why it is not possible, `grant(stored, facts, now)`
  adds treats from work facts with the daily cap. Fully tested with a fake clock.
- Stored as one JSON value in the settings table, like `office_progress`: the numbers, the sleeping flag and a few
  timestamps.
- `GET /api/office/pet` returns the state; `POST /api/office/pet/actions` with `pet`, `treat`, `play`, `rest`,
  `wake` returns the new state and the animation to play.
- Treats are granted where progress is saved today, from the same facts.

## Achievements

A few new ones, all about care, none about tokens: first treat, ten play rounds in a day, a week with at least one
action every day, bond 30.

## Phases

| Phase | What |
|---|---|
| 1 | Server: state, time, actions, treats, API, tests |
| 2 | Popup: bars, status, buttons with reasons, still frames |
| 3 | Animations for the four species and the props |
| 4 | Room pet follows the state, click opens the popup, achievements |

## Art and games (ADR-036)

- The care window draws its own 320x200 stage (`frontend/src/office/stage`): a room with the sky of the hour and
  colours that follow the mood, and the pet in front-view pixel art (big head, dark outline, cel shading). All four
  species get every action. The mouse pointer on the stage is a white pointing glove that strokes the pet.
- The window is a small handheld console: the status and bars are on the screen, the buttons below it, no scroll.
- Further improvements are planned in `docs/pet-improvement-plan.md`.
- In the Office demo the window uses a practice pet in the browser that can be woken at any time.
- Recovering faster is planned in `docs/pet-recovery-plan.md`.
- Play opens three minigames. Only a finished game counts as one play round (`play` with `game`):

| Game | How it works |
|---|---|
| Fetch | Click the floor (or arrows and Enter) to throw the ball; it runs and brings it back. 3 throws. |
| Hide and seek | It hides in one of three boxes, they shuffle, you pick one. 3 rounds. |
| Bubbles | Click to blow bubbles; it jumps for the low ones. 15 seconds. |

- Playing all three unlocks "Game night".

## Numbers to confirm

The values above are a starting point: 15 energy per play round (6 rounds from full to asleep), about 30 minutes to
wake up, 10 treats a day. They are constants in one place and easy to tune after trying it.
