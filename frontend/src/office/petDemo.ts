/**
 * A practice pet for the Office demo: the same rules as the server (backend/app/services/pet_care.py) kept in the
 * browser, so everything can be tried without touching the real pet or its achievements. In the demo it can always be
 * woken up, and it starts with a full bag of treats. Nothing is saved.
 */
import type { PetAction, PetAnimation, PetState, PetStatus } from './petCare'

const MAX = 100, FLOOR = 25, TIRED = 30, WAKE_AFTER_EXHAUSTED = 60
const MIN_NAP_S = 600, MOOD_DECAY_S = 600, FULLNESS_DECAY_S = 900, SLEEP_GAIN_PER_MIN = 2, AWAKE_GAIN_PER_MIN = 0.5

type Inner = { mood: number; energy: number; fullness: number; asleep: boolean; wakeAt: number; sleptAt: number; treats: number; at: number; pettedAt: number; games: string[] }

function statusOf(s: Inner): PetStatus {
  if (s.asleep) return 'sleeping'
  if (s.energy < TIRED) return 'tired'
  if (s.fullness < 40) return 'hungry'
  if (s.mood < 40) return 'bored'
  if (s.mood >= 75 && s.fullness >= 60) return 'happy'
  return 'content'
}

export class DemoPet {
  private s: Inner
  constructor(private clock: () => number = () => Date.now() / 1000) {
    this.s = { mood: 70, energy: MAX, fullness: 70, asleep: false, wakeAt: MAX, sleptAt: 0, treats: 20, at: clock(), pettedAt: 0, games: [] }
  }

  private tick() {
    const s = this.s, now = this.clock(), passed = Math.max(0, now - s.at)
    s.mood = Math.max(Math.min(s.mood, FLOOR), s.mood - passed / MOOD_DECAY_S)
    s.fullness = Math.max(Math.min(s.fullness, FLOOR), s.fullness - passed / FULLNESS_DECAY_S)
    s.energy = Math.min(MAX, s.energy + ((s.asleep ? SLEEP_GAIN_PER_MIN : AWAKE_GAIN_PER_MIN) * passed) / 60)
    if (s.asleep && s.energy >= s.wakeAt && now - s.sleptAt >= MIN_NAP_S) s.asleep = false
    s.at = now
  }

  state(): PetState {
    this.tick()
    const s = this.s
    return {
      mood: Math.round(s.mood), energy: Math.round(s.energy), fullness: Math.round(s.fullness), bond: 1, asleep: s.asleep, status: statusOf(s),
      wakes_in_s: s.asleep ? Math.max(0, Math.round(((s.wakeAt - s.energy) / SLEEP_GAIN_PER_MIN) * 60)) : null,
      can_wake: s.asleep,   // the demo lets you wake it whenever you like
      treats: s.treats, treats_today: 0, treats_per_day: 10, treat_stock: 20, games: [...s.games],
    }
  }

  act(action: PetAction, game?: string): { state: PetState; animation: PetAnimation } {
    this.tick()
    const s = this.s, now = this.clock()
    let animation: PetAnimation
    const no = (reason: string) => { throw new Error(reason) }
    switch (action) {
      case 'pet':
        animation = s.asleep ? 'pet_sleep' : 'pet'
        if (now - s.pettedAt >= 10) { s.mood = Math.min(MAX, s.mood + 3); s.pettedAt = now }
        break
      case 'treat':
        if (s.asleep) no('It is sleeping.')
        if (s.treats <= 0) no('No treats yet: they come from finished work.')
        if (s.fullness > 90) return { state: this.state(), animation: 'refuse' }
        s.treats--; s.fullness = Math.min(MAX, s.fullness + 20); s.mood = Math.min(MAX, s.mood + 10)
        animation = 'treat'
        break
      case 'play':
        if (s.asleep) no('It is sleeping.')
        if (game && !s.games.includes(game)) s.games.push(game)
        animation = s.energy < TIRED ? 'play_tired' : 'play'
        s.energy = Math.max(0, s.energy - 15); s.mood = Math.min(MAX, s.mood + 8)
        if (s.energy <= 0) { s.asleep = true; s.wakeAt = WAKE_AFTER_EXHAUSTED; s.sleptAt = now; animation = 'exhausted' }
        break
      case 'rest':
        if (s.asleep) no('It is already sleeping.')
        s.asleep = true; s.wakeAt = MAX; s.sleptAt = now
        animation = 'sleep'
        break
      case 'wake':
        if (!s.asleep) no('It is already awake.')
        s.asleep = false
        animation = 'wake'
        break
    }
    return { state: this.state(), animation }
  }
}
