// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { available, decorate, DECOR_ITEMS, isFixed, itemOf, MAX_DECOR, nameOf, removedKey, spotsFor, withoutThings, type Decor } from '../office/decor'
import Decorate from '../office/Decorate'
import { Grid, key } from '../office/grid'
import { makeRng } from '../office/rng'
import { SCENES } from '../office/scenes'
import type { Scene } from '../office/types'
import { World } from '../office/world'

afterEach(cleanup)

const EVERYTHING = new Set(DECOR_ITEMS.flatMap((i) => (i.needs ? [i.needs] : [])))

/** A room changed at random, as a user could: some of its things taken away, then as many added as fit. */
function changed(scene: Scene, seed: number) {
  const rng = makeRng(seed)
  const removed = scene.furniture.filter((f) => !isFixed(f) && rng.next() < 0.5).map(removedKey)
  const list: Decor[] = []
  for (let tries = 0; list.length < MAX_DECOR && tries < 30; tries++) {
    const it = rng.pick(DECOR_ITEMS)
    const free = spotsFor(decorate(scene, list, EVERYTHING, removed), it)
    if (free.length) list.push({ item: it.id, ...rng.pick(free) })
  }
  return { list, removed, room: decorate(scene, list, EVERYTHING, removed) }
}

describe('office decoration', () => {
  it('offers the floor by the walls and beside the desks, but keeps the way to every chair', () => {
    const scene = SCENES.find((s) => s.id === 'office')!
    const plant = DECOR_ITEMS.find((i) => i.kind === 'plant' && i.w === 1 && i.h === 1)!
    const spots = spotsFor(scene, plant)
    const desks = scene.furniture.filter((f) => f.kind === 'desk')
    expect(desks.every((d) => spots.some((p) => p.y >= d.y && p.y < d.y + d.h && (p.x === d.x - 1 || p.x === d.x + d.w)))).toBe(true)
    const near = scene.points.flatMap((p) => [p.at, { x: p.at.x + 1, y: p.at.y }, { x: p.at.x - 1, y: p.at.y }, { x: p.at.x, y: p.at.y + 1 }, { x: p.at.x, y: p.at.y - 1 }])
    expect(spots.some((s) => near.some((n) => n.x === s.x && n.y === s.y))).toBe(false)
  })

  it.each(SCENES.map((s) => [s.id, s] as const))('%s: has room for things, and a changed room blocks nobody', (_, scene) => {
    expect(spotsFor(scene, itemOf('pine')!).length).toBeGreaterThanOrEqual(6)
    expect(spotsFor(scene, itemOf('clock')!).length).toBeGreaterThan(0)
    for (let seed = 1; seed <= 25; seed++) {
      const { room, list, removed } = changed(scene, seed)
      const grid = new Grid(room)
      for (const p of room.points) expect(grid.path(room.door, p.at), `seed ${seed}: ${key(p.at)} ${JSON.stringify({ list, removed })}`).not.toBeNull()
    }
  }, 60_000)

  it.each(SCENES.map((s) => [s.id, s] as const))('%s: six agents work and rest in a changed room without getting stuck', (_, scene) => {
    for (let seed = 1; seed <= 20; seed++) {
      const { room, list, removed } = changed(scene, seed)
      const w = new World(room, { seed })
      const ids = ['a', 'b', 'c', 'd', 'e', 'f']
      let ts = 0
      const send = (type: Parameters<World['apply']>[0]['type'], session: string) => w.apply({ type, session, ts: ++ts, tool: 'read', code: 500, parent: session === 'a' ? undefined : 'a' })
      const run = (ms: number) => { for (let t = 0; t < ms; t += 1000 / 60) w.tick(1000 / 60) }
      ids.forEach((id) => send('session.start', id))
      const types = ['busy', 'idle', 'skill.start', 'idle', 'tool.start', 'wait.permission', 'wait.done', 'error'] as const
      for (let step = 0; step < 36; step++) { send(types[(step * 5 + seed) % types.length], ids[(step * seed) % 6]); run(700) }
      ids.forEach((id) => { send('wait.done', id); send('busy', id) })
      run(30_000)
      for (const id of ids) expect(w.chars.get(id)!.pos, `seed ${seed}: ${id} ${JSON.stringify({ list, removed })}`).toEqual(w.point(w.chars.get(id)!.desk!)!.at)
    }
  }, 120_000)

  it('takes away what the room came with, never what agents use, and frees the spot by a plant', () => {
    const cabin = SCENES.find((s) => s.id === 'cabin')!
    const fireplace = cabin.furniture.find((f) => f.kind === 'fireplace')!
    const tree = cabin.furniture.find((f) => f.kind === 'plant' && f.x === 0 && f.y === 6)!
    const desk = cabin.furniture.find((f) => f.kind === 'desk')!
    const room = withoutThings(cabin, [removedKey(fireplace), removedKey(tree), removedKey(desk)])
    expect(room.furniture).toHaveLength(cabin.furniture.length - 2)
    expect(room.points.some((p) => p.kind === 'plant' && p.at.x === 0 && p.at.y === 5)).toBe(false)
    expect(nameOf(tree, cabin.palette.plants)).toBe('Snowy pine')
    expect(spotsFor(room, itemOf('ball')!).some((p) => p.x === fireplace.x && p.y === fireplace.y)).toBe(true)
  })

  it('puts any thing in any room, and leaves out what does not fit or is not earned', () => {
    const office = SCENES[0]
    const [free] = spotsFor(office, itemOf('pine')!)
    expect(decorate(office, [{ item: 'pine', ...free }]).furniture.at(-1)).toMatchObject({ kind: 'plant', style: 'pine' })
    expect(decorate(office, [{ item: 'plant', x: office.door.x, y: office.door.y }]).furniture).toHaveLength(office.furniture.length)
    expect(decorate(office, [{ item: 'cup', ...free }], new Set()).furniture).toHaveLength(office.furniture.length)
    expect(decorate(office, [{ item: 'cup', ...free }], new Set(['finisher'])).furniture).toHaveLength(office.furniture.length + 1)
    expect(available(new Set()).some((i) => i.needs)).toBe(false)
  })

  it('places and takes away in a draft until Apply', () => {
    HTMLCanvasElement.prototype.getContext = () => null
    const apply = vi.fn()
    const office = SCENES[0]
    render(<Decorate scene={office} saved={{ list: [], removed: [] }} unlocked={new Set(['finisher'])} onApply={apply} />)
    fireEvent.click(screen.getByRole('button', { name: 'Decorate room' }))
    expect(screen.queryByRole('button', { name: 'Golden cup' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Trophies' }))
    fireEvent.click(screen.getByRole('button', { name: 'Golden cup' }))
    fireEvent.click(screen.getByRole('button', { name: 'Place' }))
    fireEvent.click(screen.getByRole('button', { name: 'Place' }))
    expect(screen.getAllByRole('button', { name: /^Remove Golden cup/ })).toHaveLength(1)
    fireEvent.click(screen.getAllByRole('button', { name: /^Remove Window/ })[0])
    expect(screen.queryByRole('button', { name: /^Remove Desk/ })).toBeNull()
    expect(apply).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(apply.mock.calls[0][0]).toMatchObject({ list: [{ item: 'cup' }], removed: ['window:1:0'] })
  })

  it('puts the chosen thing away with a second click or Escape', () => {
    HTMLCanvasElement.prototype.getContext = () => null
    render(<Decorate scene={SCENES[0]} saved={{ list: [], removed: [] }} unlocked={new Set()} onApply={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Decorate room' }))
    const pine = screen.getByRole('button', { name: 'Snowy pine' })
    expect(pine.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(pine)
    expect(pine.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(pine)
    expect(pine.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(pine)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(pine.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByText(/Nothing chosen/)).toBeTruthy()
  })
})
