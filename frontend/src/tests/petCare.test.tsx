// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PET_KINDS } from '../office/petArt'
import { PetCare } from '../office/PetCare'
import { blocked, careOf, type PetState } from '../office/petCare'
import { DURATION, drawStage } from '../office/petStage'

HTMLCanvasElement.prototype.getContext = (() => null) as never   // jsdom has no canvas
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const STATE: PetState = { mood: 70, energy: 100, fullness: 70, bond: 0, asleep: false, status: 'content', wakes_in_s: null, can_wake: false,
  treats: 0, treats_today: 0, treats_per_day: 10, treat_stock: 20 }

function fakeCtx() {
  const painted: string[] = []
  return { painted, ctx: { fillStyle: '', clearRect() {}, fillRect(x: number, y: number) { if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('bad pixel'); painted.push(String(this.fillStyle)) } } }
}

it('every species can play every animation and every mood, also without motion', () => {
  for (const { value: kind } of PET_KINDS) {
    for (const anim of Object.keys(DURATION) as (keyof typeof DURATION)[]) {
      for (const reduced of [false, true]) {
        for (const elapsed of [0, 400, 800, 1200, 1600, 2000, 2400, DURATION[anim] - 1]) {
          const { ctx, painted } = fakeCtx()
          drawStage(ctx as unknown as CanvasRenderingContext2D, { kind, status: 'content', asleep: false, anim, elapsed, t: 1234, reduced })
          expect(painted.length).toBeGreaterThan(100)
        }
      }
    }
    for (const status of ['happy', 'content', 'bored', 'hungry', 'tired', 'sleeping'] as const) {
      const { ctx } = fakeCtx()
      drawStage(ctx as unknown as CanvasRenderingContext2D, { kind, status, asleep: status === 'sleeping', anim: null, elapsed: 0, t: 5000, reduced: false })
    }
  }
})

it('says why an action is not possible', () => {
  expect(blocked('treat', STATE)).toMatch(/finished work/)
  expect(blocked('play', { ...STATE, asleep: true })).toMatch(/sleeping/)
  expect(blocked('wake', { ...STATE, asleep: true, wakes_in_s: 600 })).toMatch(/10 min/)
  expect(blocked('pet', { ...STATE, asleep: true })).toBeNull()
  expect(careOf({ ...STATE, status: 'tired' })).toEqual({ asleep: false, tired: true, happy: false, bored: false })
})

it('shows the bars, plays with the pet and explains a refusal', async () => {
  const sent: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    if (init.method === 'POST') {
      const { action } = JSON.parse(init.body)
      sent.push(action)
      if (action === 'rest') return new Response(JSON.stringify({ detail: 'It is already sleeping.' }), { status: 409 })
      return new Response(JSON.stringify({ state: { ...STATE, energy: 85, mood: 78 }, animation: 'play' }))
    }
    return new Response(JSON.stringify(STATE))
  })
  const changed = vi.fn()
  render(<PetCare kind="cat" name="Miso" reduced onClose={() => {}} onChange={changed} />)
  expect(await screen.findByText('Content')).toBeTruthy()
  expect(screen.getByRole('meter', { name: 'Energy' }).getAttribute('aria-valuenow')).toBe('100')
  expect((screen.getByRole('button', { name: 'Give treat (0)' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/No treats yet/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Play' }))
  await waitFor(() => expect(screen.getByRole('meter', { name: 'Energy' }).getAttribute('aria-valuenow')).toBe('85'))
  fireEvent.click(screen.getByRole('button', { name: 'Rest' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(sent).toEqual(['play', 'rest'])
  expect(changed).toHaveBeenCalled()
})
