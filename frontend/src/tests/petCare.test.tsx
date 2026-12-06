// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PET_KINDS } from '../office/petArt'
import { PetCare } from '../office/PetCare'
import { blocked, careOf, type PetState } from '../office/petCare'
import { DemoPet } from '../office/petDemo'
import { DURATION, renderView, STAGE_H, STAGE_W } from '../office/stage'
import { gameResult, gameView, SLOT_X, startGame, stepGame, type Game } from '../office/stage/games'
import { drawHud, wrap } from '../office/stage/hud'
import { ellipse, ramp, Raster } from '../office/stage/raster'
import { FLOOR } from '../office/stage/scene'
import { viewAt } from '../office/stage/timeline'

HTMLCanvasElement.prototype.getContext = (() => null) as never   // jsdom has no canvas
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const STATE: PetState = { mood: 70, energy: 100, fullness: 70, bond: 0, asleep: false, status: 'content', wakes_in_s: null, can_wake: false,
  treats: 0, treats_today: 0, treats_per_day: 10, treat_stock: 20 }

it('draws the status on the screen and wraps the bottom line at spaces', () => {
  expect(wrap('one two three four', 9)).toEqual(['one two', 'three', 'four'])
  const r = new Raster(STAGE_W, STAGE_H)
  drawHud(r, { name: 'Miso', status: 'Happy', mood: 50, energy: 100, fullness: 0, treats: 3, bond: 2, line: 'Having a great day.' })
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
})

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
      const { action, game } = JSON.parse(init.body)
      sent.push(game ? `${action}:${game}` : action)
      if (action === 'rest') return new Response(JSON.stringify({ detail: 'It is already sleeping.' }), { status: 409 })
      return new Response(JSON.stringify({ state: { ...STATE, energy: 85, mood: 78 }, animation: 'play' }))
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
