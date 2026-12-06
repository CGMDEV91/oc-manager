# Office pet: improvement plan (not built)

Status: proposal, waiting for review. Nothing here is implemented yet. The faster recovery ideas stay in
`docs/pet-recovery-plan.md` and are part of phase 2 below.

## What we learned from other pet games

| Source | Idea worth taking | How it fits here |
|---|---|---|
| Nintendogs | Teaching tricks with the stylus is the heart of the game, with a few new tricks a day. Walks find presents. Disc contests give a score to beat. | Tricks by gesture, an outing that finds presents, a best score per game. |
| Tamagotchi Paradise and Uni | Minigames earn points that unlock things; what you feed it changes its look; outings to new places. | Stars from games buy cosmetics; the pet grows up with looks you choose. |
| Neko Atsume and cozy games | Safety, abundance and softness: nothing is lost, nothing asks for attention, the player comes back because it is nice. | No penalties, no streaks that break, no guilt messages. |
| Coding pets (VS Code pets, Codachi, Pet Terminal, Claude Code companions) | The pet reacts to real work: a finished task, a green test, an error. Gentle decay. | It already reacts to agents; make the reactions visible in the care window too. |

Rules that stay: treats and rewards never come from tokens, nothing pushes anyone to spend quota, it never gets sick,
nothing bad happens while you are away, and all art is original.

## 1. Feel alive (small, high value)

- **Touch spots**: stroking the head, the cheek or the back gives different reactions (purr and slow blink, leans into
  the glove, rolls over for a belly rub). A tickle spot that makes it giggle.
- **Follows the glove** with its eyes and head; walks to where you click when nothing else is going on.
- **More idle life** by time of day: stretches in the morning, naps in the sun patch at noon, chases its tail, looks
  out of the window, yawns at night. Each species has two of its own (the cat kneads the rug, the dog brings a toy, the
  robot polishes its screen, the critter waters its sprout).
- **Live reactions to agents** in the window: a hop when a turn finishes, a worried look when an error comes in, a
  little dance when an error is recovered.
- **Chiptune sounds** for each action, using the existing sound settings (off by default).

## 2. Care that means something

- Faster recovery from `docs/pet-recovery-plan.md`: Tuck in, Warm milk, lullaby from finished turns, planned nap.
- **Bath and brush**: a short gesture game (rub bubbles off, brush the coat) that lifts the mood. Purely nice, no
  dirt meter that drops while you are away.
- **Food choice**: three treats with different flavours. Its favourite is discovered by trying; it does a happy dance
  with the favourite.

## 3. More to play

| Game | How it works | Like |
|---|---|---|
| **Tricks** | Draw a gesture on the screen (circle, swipe up, zigzag) to teach Sit, Spin, High five or Roll over. Two new tricks a day at most; learned tricks show up in its idle life. | Nintendogs training |
| **Disc** | Flick the glove to throw a disc; it scores by how far and clean the catch is. A best score to beat. | Nintendogs disc contest |
| **Catch the treats** | Treats fall; move the pet left and right to catch them, avoiding the rubber ducks. | Classic handheld minigames |
| **Memory paws** | It shows a pattern of paw taps, you repeat it; one longer each round. | Simon |

Each finished game is one play round, as today. Games give **stars** by score (never tokens). Best scores are kept.

## 4. Things to collect

- **Shop for stars**: hats, bows, collars, glasses, room themes (garden, beach, space), beds and toys on the floor.
  Only looks, nothing that changes the rules.
- **Outing** once every half hour: a short side view walk (park, beach, rooftop) where it sniffs around and may find a
  present box with a cosmetic. Like the walks in Nintendogs, with no waiting penalty.
- **Growing up**: after 7 and 30 bond days it grows (puppy, young, adult) and you pick one of two looks for the next
  stage. It never goes back.
- **Album**: a photo button saves the screen as a PNG to the computer, and an album page in the window keeps the
  milestones (first trick, first present, growing up).

## 5. Achievements

Trick master (5 tricks), Best friends (30 bond days), Fashionista (5 cosmetics), Explorer (all outing places),
High score (beat your best disc score 3 times), Sweet dreams (tuck it in 10 times).

## Server

- New stored fields in `pet_care.py`: `tricks`, `stars`, `owned`, `wearing`, `best` (per game), `stage`, `look`,
  `outing_at`, `favourite`. All small; no history and nothing about prompts or code.
- New actions: `teach` (trick), `buy`, `wear`, `outing`, `grow`, plus `game` values `disc`, `catch`, `memory` with a
  `score`. The server checks limits (two tricks a day, prices, outing every 30 minutes) and caps scores per game.
- Tests with a fake clock for each limit.

## Phases

1. Feel alive: touch spots, follow the glove, idle life, live agent reactions, sounds.
2. Recovery (the recovery plan), bath and brush, food choice.
3. Tricks and Disc, stars and best scores.
4. Catch the treats and Memory paws.
5. Shop, cosmetics on the pet and in the room, outing with presents.
6. Growing up, album and photo, the new achievements.

Each phase ends with tests, screenshots, the help text and an install update, and waits for review before the next.

## Sources

- Nintendogs features: https://en.wikipedia.org/wiki/Nintendogs, https://gamespot.com/reviews/nintendogs-review/1900-6131604/
- Tamagotchi Paradise: https://www.engadget.com/gaming/tamagotchi-paradise-trades-stressful-virtual-pet-parenting-for-nature-and-tranquility-130049511.html
- Cozy design: https://medium.com/kitfox-games/designing-for-coziness-d33d2519a59e, https://ludusnovus.net/2015/07/30/the-feline-grace-of-neko-atsume
- Coding pets: https://github.com/tonybaloney/vscode-pets, https://github.com/blairjordan/codachi, https://code.visualstudio.com/docs/agents/reference/chat-pet
