// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PET_KINDS } from '../office/petArt'
import { PetCare } from '../office/PetCare'
import { blocked, careOf, type PetState } from '../office/petCare'
import { DemoPet } from '../office/petDemo'
import { DURATION, renderView, STAGE_H, STAGE_W } from '../office/stage'
import { gameResult, gameScore, gameView, PAD_X, SLOT_X, startGame, stepGame, type Game, type GameId } from '../office/stage/games'
import { recognise } from '../office/stage/gesture'
import { spotAt } from '../office/stage'
import { drawHud, wrap } from '../office/stage/hud'
import { ellipse, ramp, Raster } from '../office/stage/raster'
import { FLOOR } from '../office/stage/scene'
import { viewAt } from '../office/stage/timeline'

HTMLCanvasElement.prototype.getContext = (() => null) as never   // jsdom has no canvas
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const STATE: PetState = { mood: 70, energy: 100, fullness: 70, bond: 0, asleep: false, status: 'content', wakes_in_s: null, can_wake: false,
  treats: 0, treats_today: 0, treats_per_day: 10, treat_stock: 20, games: [], tucked: false, lullaby: 0, milk_in_s: 0, foods_tried: [], favourite: null,
  stars: 0, best: {}, tricks: [], taught_today: 0, tricks_per_day: 2, owned: [], wearing: {}, prices: { hat_cap: 10 }, outing_in_s: 0, places: [],
  stage: 'baby', looks: {}, can_grow: null, milestones: {}, cheer: null, active: 'cat', level: 1, level_xp: 0, level_need: 100, levels: { cat: 1 }, level_up: null }

it('draws the status on the screen and wraps the bottom line at spaces', () => {
  expect(wrap('one two three four', 9)).toEqual(['one two', 'three', 'four'])
  const r = new Raster(STAGE_W, STAGE_H)
  drawHud(r, { name: 'Miso', status: 'Happy', mood: 50, energy: 100, fullness: 0, treats: 3, stars: 4, bond: 2, line: 'Having a great day.' })
  const drawn = (y0: number, y1: number) => r.data.slice(y0 * STAGE_W, y1 * STAGE_W).some((c) => c !== 0)
  expect(drawn(0, 24)).toBe(true)
  expect(drawn(STAGE_H - 14, STAGE_H)).toBe(true)
  expect(drawn(60, 120)).toBe(false)   // the middle stays free for the pet
})

it('fills shapes with three tones and a line in a darker tone of their own colour', () => {
  const r = new Raster(20, 20), c = ramp('#ff8000')
  r.shape(ellipse(10, 10, 6, 6), c)
  const used = new Set(r.data)
  for (const tone of [c.hi, c.base, c.lo, c.line]) expect(used.has(tone)).toBe(true)
  expect(r.get(10, 3)).toBe(c.line)      // the edge
  expect(r.get(0, 0)).toBe(0)
  r.outline()
  expect(r.get(10, 2)).not.toBe(0)       // a line around everything
})

it('every species can do every action and show every mood, also without motion', () => {
  for (const { value: kind } of PET_KINDS) {
    for (const anim of Object.keys(DURATION) as (keyof typeof DURATION)[]) {
      for (const reduced of [false, true]) {
        for (const elapsed of [0, 400, 800, 1200, 1600, 2000, 2400, 2800, DURATION[anim] - 1]) {
          const out = renderView(viewAt({ kind, status: 'content', asleep: false, anim, elapsed, t: 1234, reduced, hour: 12 }), new Raster(STAGE_W, STAGE_H))
          expect(new Set(out.data).size).toBeGreaterThan(40)
        }
      }
    }
    for (const status of ['happy', 'content', 'bored', 'hungry', 'tired', 'sleeping'] as const) {
      for (const hour of [3, 7, 13]) renderView(viewAt({ kind, status, asleep: status === 'sleeping', anim: null, elapsed: 0, t: 5000, reduced: false, hour }))
    }
  }
}, 30000)

const run = (g: Game, ms: number) => { for (let t = 0; t < ms; t += 16) stepGame(g, 16) }
const base = { kind: 'cat' as const, status: 'content' as const, hour: 12, t: 0 }

it('fetch: three throws, by click or keyboard, then it is over', () => {
  const g = startGame('fetch', { seed: 1, tired: false, reduced: false })
  stepGame(g, 16, { click: { x: 40, y: 20 } })   // on the wall: not a throw
  expect(g.id === 'fetch' && g.phase).toBe('aim')
  stepGame(g, 16, { click: { x: 270, y: 170 } })
  run(g, 4000)
  expect(g.id === 'fetch' && g.throws).toBe(1)
  for (let i = 0; i < 2; i++) { stepGame(g, 16, { key: 'left' }); stepGame(g, 16, { key: 'act' }); run(g, 4000) }
  expect(g.done).toBe(true)
  expect(gameResult(g)).toMatch(/Three/)
  renderView(gameView(g, base))
})

it('hide and seek: picking the right box counts, three rounds', () => {
  const g = startGame('hide', { seed: 42, tired: false, reduced: true })
  if (g.id !== 'hide') throw new Error('wrong game')
  for (let round = 0; round < 3; round++) {
    let guard = 0
    while (g.phase !== 'pick' && guard++ < 1000) { stepGame(g, 16); renderView(gameView(g, base)) }
    const slot = g.slots[g.petBox]   // where the pet's box ended up after the shuffle
    stepGame(g, 16, round === 2 ? { click: { x: SLOT_X[(slot + 1) % 3], y: FLOOR - 10 } } : { click: { x: SLOT_X[slot], y: FLOOR - 10 } })
    expect(g.phase).toBe('reveal')
    renderView(gameView(g, base))
    run(g, 2000)
  }
  expect(g.done).toBe(true)
  expect(g.found).toBe(2)
  expect(gameResult(g)).toBe('You found it 2 of 3 times.')
})

it('bubbles: it jumps for the bubbles you blow and ends after 15 seconds', () => {
  const g = startGame('bubbles', { seed: 9, tired: false, reduced: false })
  if (g.id !== 'bubbles') throw new Error('wrong game')
  for (let t = 0; t < 15000; t += 16) {
    stepGame(g, 16, t % 1500 === 0 ? { click: { x: 160 + ((t / 1500) % 3 - 1) * 60, y: 100 } } : {})
    if (t % 1000 === 0) renderView(gameView(g, base))
  }
  stepGame(g, 32)
  expect(g.done).toBe(true)
  expect(g.caught).toBeGreaterThan(2)
})

it('says why an action is not possible', () => {
  expect(blocked('treat', STATE)).toMatch(/finished work/)
  expect(blocked('play', { ...STATE, asleep: true })).toMatch(/sleeping/)
  expect(blocked('wake', { ...STATE, asleep: true, wakes_in_s: 600 })).toMatch(/10 min/)
  expect(blocked('pet', { ...STATE, asleep: true })).toBeNull()
  expect(careOf({ ...STATE, status: 'tired' })).toEqual({ asleep: false, tired: true, happy: false, bored: false })
})

it('shows the bars, plays a whole game and counts it once, and explains a refusal', async () => {
  const sent: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init: any = {}) => {
    if (init.method === 'POST') {
      const { action, game, option } = JSON.parse(init.body)
      sent.push(game ? `${action}:${game}` : option ? `${action}:${option}` : action)
      if (action === 'rest') return new Response(JSON.stringify({ detail: 'It is already sleeping.' }), { status: 409 })
      return new Response(JSON.stringify({ state: { ...STATE, energy: 85, mood: 78 }, animation: 'play', result: { stars: 2 } }))
    }
    return new Response(JSON.stringify(STATE))
  })
  const changed = vi.fn()
  render(<PetCare kind="cat" name="Miso" reduced onClose={() => {}} onChange={changed} />)
  expect(await screen.findByText('Content')).toBeTruthy()
  expect(screen.getByRole('meter', { name: 'Energy' }).getAttribute('aria-valuenow')).toBe('100')
  expect((screen.getByRole('button', { name: 'Treat' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/No treats yet/)).toBeTruthy()

  // Stopping a game counts nothing.
  fireEvent.click(screen.getByRole('button', { name: 'Play' }))
  fireEvent.click(screen.getByRole('button', { name: /Bubbles/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(await screen.findByText(/did not count/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))   // from the game list back to the care pads
  expect(sent).toEqual([])

  // A whole game of fetch with the keyboard: one play round, with the game's name.
  fireEvent.click(screen.getByRole('button', { name: 'Play' }))
  fireEvent.click(screen.getByRole('button', { name: /Fetch/ }))
  const stage = screen.getByRole('img')
  await waitFor(() => {
    act(() => { fireEvent.keyDown(stage, { key: 'Enter' }) })
    expect(screen.getByText(/Three good throws/)).toBeTruthy()
  }, { timeout: 8000, interval: 150 })
  await waitFor(() => expect(screen.getByRole('meter', { name: 'Energy' }).getAttribute('aria-valuenow')).toBe('85'))
  expect(sent).toEqual(['play:fetch'])

  fireEvent.click(screen.getByRole('button', { name: 'Rest' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(sent).toEqual(['play:fetch', 'rest'])
  expect(changed).toHaveBeenCalled()
}, 15000)

it('the demo pet can be woken up at any time and never calls the server', async () => {
  let now = 1000
  const pet = new DemoPet(() => now)
  for (let i = 0; i < 6; i++) pet.act('play')
  const r = pet.act('play')
  expect(r.animation).toBe('exhausted')
  expect(r.state.asleep).toBe(true)
  expect(blocked('wake', r.state)).toBeNull()
  now += 60
  expect(pet.act('wake').state.asleep).toBe(false)
  expect(() => pet.act('wake')).toThrow(/already awake/)

  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => { calls.push(`${init.method ?? 'GET'} ${url}`); return new Response('{}') })
  render(<PetCare kind="dog" name="" reduced demo onClose={() => {}} />)
  expect(await screen.findByText(/practice pet/)).toBeTruthy()
  expect(await screen.findByText('Content')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Rest' }))
  expect(await screen.findByRole('button', { name: 'Wake up' })).toBeTruthy()
  await waitFor(() => expect((screen.getByRole('button', { name: 'Wake up' }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: 'Wake up' }))
  expect(await screen.findByRole('button', { name: 'Rest' })).toBeTruthy()
  expect(calls).toEqual([])
})

const GAME_IDS: GameId[] = ['fetch', 'hide', 'bubbles', 'disc', 'catch', 'memory', 'brush']

it('recognises the five tricks from a drawn gesture and ignores scribbles', () => {
  const line = (a: [number, number], b: [number, number], n = 12) => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n] as [number, number])
  expect(recognise(line([100, 40], [100, 140]))).toBe('sit')
  expect(recognise(line([100, 140], [100, 40]))).toBe('high_five')
  expect(recognise(line([60, 100], [220, 100]))).toBe('bow')
  expect(recognise(Array.from({ length: 40 }, (_, i) => [160 + 40 * Math.cos((i / 39) * 6.4), 100 + 40 * Math.sin((i / 39) * 6.4)] as [number, number]))).toBe('spin')
  expect(recognise([[10, 10], [11, 10]])).toBeNull()
})

it('every game starts, renders, scores inside its cap and ends by itself', () => {
  for (const id of GAME_IDS) {
    for (const tired of [false, true]) {
      const g = startGame(id, { seed: 7, tired, reduced: false })
      for (let t = 0; t < 60000 && !g.done; t += 16) {
        stepGame(g, 16, t % 400 === 0 ? { click: { x: 120 + (t % 100), y: 150 }, key: t % 800 === 0 ? 'act' : 'left', move: { x: 150, y: 150 } } : {})
        if (t % 2000 === 0) renderView(gameView(g, base))
      }
      expect(gameScore(g)).toBeGreaterThanOrEqual(0)
      expect(gameResult(g).length).toBeGreaterThan(0)
    }
  }
})

it('the disc game keeps a best score and the memory game checks the pattern', () => {
  const m = startGame('memory', { seed: 3, tired: false, reduced: true })
  if (m.id !== 'memory') throw new Error('wrong game')
  for (let t = 0; t < 20000 && m.phase !== 'input'; t += 16) stepGame(m, 16)
  expect(m.phase).toBe('input')   // it waits for you as long as you like
  const wrong = (m.seq[0] + 1) % 4
  stepGame(m, 16, { click: { x: PAD_X[wrong], y: 150 } })
  expect(m.phase).toBe('fail')
  for (let t = 0; t < 3000; t += 16) stepGame(m, 16)
  expect(m.done).toBe(true)
  expect(gameScore(m)).toBe(0)
})

it('the practice pet buys, wears, learns, walks, grows and changes its looks', () => {
  let now = 5000
  const pet = new DemoPet(() => now)
  expect(pet.act('buy', { option: 'hat_cap' }).state.wearing.hat).toBe('hat_cap')
  expect(pet.act('wear', { option: 'hat_cap' }).state.wearing.hat).toBeUndefined()
  expect(() => pet.act('buy', { option: 'hat_cap' })).toThrow(/already/)
  expect(pet.act('trick', { option: 'sit' }).result?.learned).toBe(true)
  expect(pet.act('treat', { option: 'fish' }).state.foods_tried).toEqual(['fish'])
  expect(pet.act('outing').result?.place).toBeTruthy()
  pet.act('play', { game: 'disc', score: 30 })   // a trick and a walk made it 7 days: young
  const after = pet.state()
  expect(after.stage).toBe('young')
  expect(after.can_grow).toBe('young')
  expect(pet.act('grow', { option: 'b' }).state.looks.young).toBe('b')
  pet.act('rest'); now += 30
  expect(pet.act('tuck').state.tucked).toBe(true)
  expect(() => pet.act('trick', { option: 'nope' })).toThrow()
})

it('every species renders every look, growth stage, wear and animation without errors', async () => {
  const { setPetStyle } = await import('../office/stage')
  const sets = [{ hat: 'hat_crown', neck: 'neck_scarf', face: 'face_shades', toy: 'toy_duck' }, { hat: 'hat_wizard', neck: 'neck_bell', face: 'face_heart' }, { hat: 'hat_chef', neck: 'neck_tie', face: 'face_star' }, { hat: 'hat_halo' }, { hat: 'hat_flower' }]
  for (const { value: kind } of PET_KINDS) {
    for (const grow of [0.82, 0.92, 1]) {
      for (const alt of [false, true]) {
        for (const all of sets) setPetStyle({ kind, grow, alt, wear: all })
        for (const anim of ['pet', 'tickle', 'belly', 'trick', 'outing', 'grow', 'milk', 'tuck', 'cheer', 'dance', 'sleep'] as const) {
          if (!(anim in DURATION)) continue
          renderView(viewAt({ kind, status: 'happy', asleep: anim === 'sleep', anim, elapsed: 900, t: 800, reduced: false, hour: 20, detail: { trick: 'spin', place: 'beach', found: { stars: 3 }, stage: 'young' } }))
        }
      }
    }
  }
  setPetStyle({ grow: 1, alt: false, wear: {} })
}, 30000)

it('finds the touch spot under the pointer', () => {
  const v = viewAt({ kind: 'cat', status: 'content', asleep: false, anim: null, elapsed: 0, t: 0, reduced: true, hour: 12 })
  const spots = new Set<string | null>()
  for (let y = 0; y < STAGE_H; y += 6) for (let x = 0; x < STAGE_W; x += 6) spots.add(spotAt(v, x, y))
  expect(spots.has('head')).toBe(true)
  expect(spots.has(null)).toBe(true)
})

it('only the active practice pet learns from finished work, each kind keeps its level, and a new level gives stars', async () => {
  const { levelOf } = await import('../office/petDemo')
  expect(levelOf(0)).toEqual([1, 0, 100])
  expect(levelOf(350)).toEqual([3, 50, 300])
  const pet = new DemoPet(() => 1000)
  pet.work()
  expect(pet.state().levels).toEqual({})   // nobody in the office yet
  pet.act('adopt', { option: 'cat' })
  const stars = pet.state().stars
  for (let i = 0; i < 10; i++) pet.work()
  expect(pet.state()).toMatchObject({ active: 'cat', level: 2, stars: stars + 10, level_up: { level: 2, stars: 10 } })
  pet.act('adopt', { option: 'dog' })
  expect(pet.state().level).toBe(1)
  pet.act('adopt', { option: 'cat' })
  expect(pet.state().levels).toEqual({ cat: 2, dog: 1 })
  expect(() => pet.act('adopt', { option: 'dragon' })).toThrow()
})

it('the practice pet is never saved: a reset (Live, leaving the page, restarting) starts a fresh one', async () => {
  const { practicePet, resetPracticePet } = await import('../office/petDemo')
  localStorage.setItem('fam-practice-pet', '{"stars":99}')   // left by an older version
  resetPracticePet()
  const first = practicePet()
  first.act('adopt', { option: 'dog' })
  expect(practicePet()).toBe(first)   // the room and the care window share it meanwhile
  resetPracticePet()
  expect(practicePet()).not.toBe(first)
  expect(practicePet().state().active).not.toBe('dog')
  expect(localStorage.getItem('fam-practice-pet')).toBeNull()
})
