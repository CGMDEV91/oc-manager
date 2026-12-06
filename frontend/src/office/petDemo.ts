/**
 * A practice pet for the Office demo: the same rules as the server (backend/app/services/pet_care.py) kept in the
 * browser, so everything can be tried without touching the real pet or its achievements. In the demo it can always be
 * woken up, it starts with a full bag of treats and some stars, walks and lessons have no waiting time, and it ages quickly
 * (every game, lesson or walk is three days) so the growing up can be tried. It is remembered in this browser (localStorage) and never reaches the server.
 */
import type { PetAction, PetAnimation, PetReply, PetResult, PetState, PetStatus } from './petCare'
import { FOODS, ITEMS, PRICES, type Slot } from './petShop'

const MAX = 100, FLOOR = 25, TIRED = 30, WAKE_AFTER_EXHAUSTED = 60
const MIN_NAP_S = 600, MOOD_DECAY_S = 600, FULLNESS_DECAY_S = 900, SLEEP_GAIN_PER_MIN = 2, AWAKE_GAIN_PER_MIN = 0.5
const MAX_SCORE: Record<string, number> = { fetch: 3, hide: 3, bubbles: 40, disc: 30, catch: 40, memory: 10, brush: 20 }
const TRICKS = ['sit', 'spin', 'high_five', 'roll_over', 'bow']
const PLACES = ['park', 'beach', 'rooftop']
const GROW_DAYS: [string, number][] = [['young', 7], ['adult', 30]]
const MILK_COOLDOWN_S = 3600
const KINDS = ['critter', 'cat', 'dog', 'robot'], LEVEL_CAP = 30, LEVEL_STARS = 10
/** (level, experience into it, experience it needs): level n needs 100 * n, like the server. */
export function levelOf(xp: number): [number, number, number] {
  let level = 1, left = Math.max(0, Math.floor(xp))
  while (level < LEVEL_CAP && left >= 100 * level) { left -= 100 * level; level++ }
  return [level, left, 100 * level]
}

type Inner = {
  mood: number; energy: number; fullness: number; asleep: boolean; wakeAt: number; sleptAt: number; treats: number; at: number
  pettedAt: number; games: string[]; tucked: boolean; planned: boolean; lullaby: number; milkAt: number
  foodsTried: string[]; favourite: string; stars: number; best: Record<string, number>; tricks: string[]
  owned: string[]; wearing: Partial<Record<Slot, string>>; places: string[]; bond: number; looks: Record<string, 'a' | 'b'>
  milestones: Record<string, string>; cheer: PetState['cheer']; napEnd: number
  active: string | null; xp: Record<string, number>; levelUp: PetState['level_up']
}

function statusOf(s: Inner): PetStatus {
  if (s.asleep) return 'sleeping'
  if (s.energy < TIRED) return 'tired'
  if (s.fullness < 40) return 'hungry'
  if (s.mood < 40) return 'bored'
  if (s.mood >= 75 && s.fullness >= 60) return 'happy'
  return 'content'
}

const stageOf = (bond: number): PetState['stage'] => GROW_DAYS.reduce<PetState['stage']>((stage, [name, days]) => (bond >= days ? (name as PetState['stage']) : stage), 'baby')
const pendingGrowth = (s: Inner) => (GROW_DAYS.find(([name, days]) => s.bond >= days && !(name in s.looks))?.[0] ?? null) as PetState['can_grow']

/** The one practice pet of the page: the Office room and the care window show the same one, so both sleep and wake together. */
let shared: DemoPet | null = null
const STORE = 'fam-practice-pet'
/** The practice pet remembers itself in this browser (stars, tricks, what it wears...), so closing the window or the page keeps it. */
export const practicePet = () => {
  if (!shared) {
    shared = new DemoPet()
    try { const saved = localStorage.getItem(STORE); if (saved) shared.restore(JSON.parse(saved)) } catch { /* nothing saved, or unreadable */ }
    shared.onSave = (snapshot) => { try { localStorage.setItem(STORE, JSON.stringify(snapshot)) } catch { /* storage is full or blocked */ } }
  }
  return shared
}

export class DemoPet {
  private s: Inner
  constructor(private clock: () => number = () => Date.now() / 1000) {
    this.s = {
      mood: 70, energy: MAX, fullness: 70, asleep: false, wakeAt: MAX, sleptAt: 0, treats: 20, at: clock(), pettedAt: 0, games: [],
      tucked: false, planned: false, lullaby: 0, milkAt: 0, foodsTried: [], favourite: FOODS[Math.floor(clock()) % FOODS.length].id,
      stars: 40, best: {}, tricks: [], owned: [], wearing: {}, places: [], bond: 1, looks: {}, milestones: {}, cheer: null, napEnd: 0, active: null, xp: {}, levelUp: null,
    }
  }

  /** Finished work of the (simulated) team: a cheer, and experience for the pet in the office, with stars at a new level. */
  work(kind: 'done' | 'recovered' = 'done') {
    this.tick()
    const s = this.s, now = this.clock()
    s.cheer = { kind, at: now }
    if (s.active) {
      const before = levelOf(s.xp[s.active] ?? 0)[0]
      s.xp[s.active] = (s.xp[s.active] ?? 0) + (kind === 'recovered' ? 15 : 10)
      const after = levelOf(s.xp[s.active])[0]
      if (after > before) { const stars = LEVEL_STARS * (after - before); s.stars += stars; s.levelUp = { kind: s.active, level: after, stars, at: now } }
    }
    this.onSave?.(this.s)
  }
  /** Called after every change, with what to keep. */
  onSave: ((snapshot: unknown) => void) | null = null
  restore(snapshot: Partial<Inner>) { Object.assign(this.s, snapshot, { at: this.clock() }) }
  private rate() { return SLEEP_GAIN_PER_MIN * (this.s.tucked ? 1.5 : this.s.planned ? 1.25 : 1) }
  private wake() { Object.assign(this.s, { asleep: false, tucked: false, planned: false, lullaby: 0, napEnd: 0 }) }
  private mark(name: string) { this.s.milestones[name] ??= new Date(this.clock() * 1000).toISOString().slice(0, 10) }

  private tick() {
    const s = this.s, now = this.clock(), passed = Math.max(0, now - s.at)
    s.mood = Math.max(Math.min(s.mood, FLOOR), s.mood - passed / MOOD_DECAY_S)
    s.fullness = Math.max(Math.min(s.fullness, FLOOR), s.fullness - passed / FULLNESS_DECAY_S)
    s.energy = Math.min(MAX, s.energy + (((s.asleep ? this.rate() : AWAKE_GAIN_PER_MIN) * passed) / 60))
    if (s.asleep && s.energy >= s.wakeAt && now - s.sleptAt >= MIN_NAP_S) this.wake()
    else if (s.asleep && s.napEnd && now >= s.napEnd) this.wake()   // not worn out: it gets up whenever it feels like it
    s.at = now
  }

  state(): PetState {
    this.tick()
    const s = this.s, now = this.clock()
    const tried = s.foodsTried
    const lv = s.active ? levelOf(s.xp[s.active] ?? 0) : [1, 0, 100]
    return {
      mood: Math.round(s.mood), energy: Math.round(s.energy), fullness: Math.round(s.fullness), bond: s.bond, asleep: s.asleep, status: statusOf(s),
      wakes_in_s: s.asleep ? Math.max(0, Math.round(((s.wakeAt - s.energy) / this.rate()) * 60)) : null,
      can_wake: s.asleep,   // the demo lets you wake it whenever you like
      treats: s.treats, treats_today: 0, treats_per_day: 10, treat_stock: 20, games: [...s.games],
      tucked: s.tucked, lullaby: Math.round(s.lullaby), milk_in_s: s.milkAt ? Math.max(0, Math.round(MILK_COOLDOWN_S - (now - s.milkAt))) : 0,
      foods_tried: [...tried], favourite: tried.includes(s.favourite) ? s.favourite : null,
      stars: s.stars, best: { ...s.best }, tricks: [...s.tricks], taught_today: 0, tricks_per_day: 99,
      owned: [...s.owned], wearing: { ...s.wearing }, prices: PRICES,
      outing_in_s: 0, places: [...s.places], stage: stageOf(s.bond), looks: { ...s.looks }, can_grow: pendingGrowth(s),
      milestones: { ...s.milestones }, cheer: s.cheer,
      active: s.active, level: lv[0], level_xp: lv[1], level_need: lv[2],
      levels: Object.fromEntries(Object.entries(s.xp).map(([k, x]) => [k, levelOf(x)[0]])), level_up: s.levelUp,
    }
  }

  act(action: PetAction, o: { game?: string; score?: number; option?: string } = {}): PetReply {
    this.tick()
    const s = this.s, now = this.clock(), { game, score, option } = o
    let animation: PetAnimation
    const result: PetResult = {}
    const no = (reason: string): never => { throw new Error(reason) }
    const asleepNo = () => { if (s.asleep) no('It is sleeping.') }
    switch (action) {
      case 'pet':
        animation = s.asleep ? 'pet_sleep' : 'pet'
        if (now - s.pettedAt >= 10) { s.mood = Math.min(MAX, s.mood + 3); s.pettedAt = now }
        break
      case 'treat':
        asleepNo()
        if (option && !FOODS.some((f) => f.id === option)) no('Unknown treat.')
        if (s.treats <= 0) no('No treats yet: they come from finished work.')
        if (s.fullness > 90) return { state: this.state(), animation: 'refuse' }
        s.treats--; s.fullness = Math.min(MAX, s.fullness + 20); s.mood = Math.min(MAX, s.mood + 10)
        if (option) {
          if (!s.foodsTried.includes(option)) s.foodsTried.push(option)
          if (option === s.favourite) { s.mood = Math.min(MAX, s.mood + 5); result.loved = true }
        }
        animation = 'treat'
        break
      case 'play': {
        asleepNo()
        if (game && !(game in MAX_SCORE)) no('Unknown game.')
        if (game && !s.games.includes(game)) s.games.push(game)
        if (game) {
          const top = MAX_SCORE[game], points = Math.max(0, Math.min(Math.round(score ?? 0), top))
          const earned = score === undefined ? 1 : 1 + Number(points >= 0.4 * top) + Number(points >= 0.75 * top)
          s.stars += earned; result.stars = earned
          const before = s.best[game] ?? 0
          if (points > before) { s.best[game] = points; if (game === 'disc' && before > 0) result.high = true }
        }
        animation = s.energy < TIRED ? 'play_tired' : 'play'
        s.energy = Math.max(0, s.energy - 15); s.mood = Math.min(MAX, s.mood + 8)
        if (s.energy <= 0) { Object.assign(s, { asleep: true, wakeAt: WAKE_AFTER_EXHAUSTED, sleptAt: now, tucked: false, planned: false, lullaby: 0, napEnd: 0 }); animation = 'exhausted' }
        break
      }
      case 'rest':
        if (s.asleep) no('It is already sleeping.')
        Object.assign(s, { asleep: true, wakeAt: MAX, sleptAt: now, tucked: false, planned: true, lullaby: 0, napEnd: s.energy >= TIRED ? now + 300 + Math.random() * 900 : 0 })
        animation = 'sleep'
        break
      case 'wake':
        if (!s.asleep) no('It is already awake.')
        this.wake()
        animation = 'wake'
        break
      case 'tuck':
        if (!s.asleep) no('Only a sleeping pet can be tucked in.')
        if (s.tucked) no('It is already tucked in.')
        s.tucked = true; s.mood = Math.min(MAX, s.mood + 2)
        animation = 'tuck'
        break
      case 'milk':
        if (!s.asleep) no('Warm milk is for a sleeping pet.')
        if (s.treats < 2) no('Warm milk costs 2 treats: they come from finished work.')
        if (s.milkAt && now - s.milkAt < MILK_COOLDOWN_S) no(`It had warm milk lately. Again in about ${Math.max(1, Math.round((MILK_COOLDOWN_S - (now - s.milkAt)) / 60))} min.`)
        s.treats -= 2; s.milkAt = now; s.energy = Math.min(MAX, s.energy + 25)
        if (s.energy >= WAKE_AFTER_EXHAUSTED) { this.wake(); result.woke = true }
        animation = 'milk'
        break
      case 'trick':
        asleepNo()
        if (!option || !TRICKS.includes(option)) no('Unknown trick.')
        if (!s.tricks.includes(option!)) { s.tricks.push(option!); s.mood = Math.min(MAX, s.mood + 4); result.learned = true; this.mark('first_trick') }
        else if (now - s.pettedAt >= 10) { s.mood = Math.min(MAX, s.mood + 3); s.pettedAt = now }
        animation = 'trick'
        break
      case 'buy': {
        const item = ITEMS.find((i) => i.id === option)
        if (!item) no('Unknown item.')
        if (s.owned.includes(item!.id)) no('You already have it.')
        if (s.stars < PRICES[item!.id]) no(`Not enough stars: it costs ${PRICES[item!.id]}. Finished games earn stars.`)
        s.stars -= PRICES[item!.id]; s.owned.push(item!.id); s.wearing[item!.slot] = item!.id; this.mark('first_accessory')
        animation = 'pet'
        break
      }
      case 'wear': {
        const item = ITEMS.find((i) => i.id === option)
        if (!item || !s.owned.includes(item.id)) no('You do not have that.')
        if (s.wearing[item!.slot] === item!.id) delete s.wearing[item!.slot]
        else s.wearing[item!.slot] = item!.id
        animation = 'pet'
        break
      }
      case 'outing': {
        asleepNo()
        if (s.energy < 20) no('Too tired for a walk. Let it rest first.')
        const place = PLACES[Math.floor(Math.random() * PLACES.length)], roll = Math.random()
        const unowned = ITEMS.filter((i) => !s.owned.includes(i.id))
        const found: NonNullable<PetResult['found']> = {}
        if (roll < 0.45) { found.stars = 3 + Math.floor(Math.random() * 4); s.stars += found.stars }
        else if (roll < 0.7 && unowned.length) { found.item = unowned[Math.floor(Math.random() * unowned.length)].id; s.owned.push(found.item) }
        if (found.stars || found.item) this.mark('first_present')
        s.energy = Math.max(0, s.energy - 10); s.mood = Math.min(MAX, s.mood + 6)
        if (!s.places.includes(place)) s.places.push(place)
        this.mark('first_walk')
        Object.assign(result, { place, found })
        animation = 'outing'
        break
      }
      case 'adopt':
        if (!option || !KINDS.includes(option)) no('Unknown kind of pet.')
        s.active = option!; s.xp[option!] ??= 0
        animation = 'pet'
        break
      case 'grow': {
        const stage = pendingGrowth(s)
        if (!stage) no('It has nothing to grow into yet.')
        if (option !== 'a' && option !== 'b') no('Choose a look.')
        s.looks[stage!] = option as 'a' | 'b'
        const next = GROW_DAYS.find(([name]) => !(name in s.looks))
        if (next) s.bond = Math.max(s.bond, next[1])   // it ages quickly here, so the next stage can be tried at once
        this.mark(`grew_${stage}`)
        result.stage = stage!
        animation = 'grow'
        break
      }
    }
    if (['play', 'trick', 'outing'].includes(action) && (action !== 'play' || game)) s.bond += 3   // it ages quickly here
    this.onSave?.(this.s)
    return { state: this.state(), animation, result }
  }
}
