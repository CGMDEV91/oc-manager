// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { available, canPlace, decorate, MAX_DECOR, type Decor } from '../office/decor'
import Decorate from '../office/Decorate'
import { Grid, key } from '../office/grid'
import { makeRng } from '../office/rng'
import { SCENES } from '../office/scenes'
import type { Scene } from '../office/types'
import { World } from '../office/world'

afterEach(cleanup)

const spots = (room: Scene) => room.tiles.flatMap((row, y) => [...row].map((_, x) => ({ x, y }))).filter((p) => canPlace(room, p.x, p.y))

/** A room filled at random, one thing at a time, as a user could. */
function filled(scene: Scene, seed: number) {
  const rng = makeRng(seed)
  const list: Decor[] = []
  while (list.length < MAX_DECOR) {
    const free = spots(decorate(scene, list))
    if (!free.length) break
    list.push({ item: 'crates', ...rng.pick(free) })
  }
  return { list, room: decorate(scene, list) }
}

describe('office decoration', () => {
  it.each(SCENES.map((s) => [s.id, s] as const))('%s: has places, and a full room blocks nobody', (_, scene) => {
    expect(spots(scene).length).toBeGreaterThanOrEqual(MAX_DECOR)
    for (let seed = 1; seed <= 150; seed++) {
      const { room, list } = filled(scene, seed)
      const grid = new Grid(room)
      for (const p of room.points) expect(grid.path(room.door, p.at), `seed ${seed}: ${key(p.at)} ${JSON.stringify(list)}`).not.toBeNull()
    }
  }, 30_000)

  it.each(SCENES.map((s) => [s.id, s] as const))('%s: six agents work and rest in a full room without getting stuck', (_, scene) => {
    for (let seed = 1; seed <= 80; seed++) {
      const { room, list } = filled(scene, seed)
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
      for (const id of ids) expect(w.chars.get(id)!.pos, `seed ${seed}: ${id} ${JSON.stringify(list)}`).toEqual(w.point(w.chars.get(id)!.desk!)!.at)
    }
  }, 60_000)

  it('leaves out what does not fit, is too much or is not earned', () => {
    const office = SCENES[0]
    const free = spots(office)[0]
    expect(decorate(office, [{ item: 'plant', x: office.door.x, y: office.door.y }]).furniture).toHaveLength(office.furniture.length)
    expect(decorate(office, [{ item: 'cup', ...free }], new Set()).furniture).toHaveLength(office.furniture.length)
    expect(decorate(office, [{ item: 'cup', ...free }], new Set(['finisher'])).furniture).toHaveLength(office.furniture.length + 1)
    expect(available(new Set()).map((i) => i.id)).toEqual(['plant', 'lamp', 'crates'])
  })

  it('places and removes in a draft until Apply', () => {
    const apply = vi.fn()
    render(<Decorate scene={SCENES[0]} saved={[]} unlocked={new Set(['finisher'])} onApply={apply} />)
    fireEvent.click(screen.getByRole('button', { name: 'Decorate' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Golden cup' }))
    fireEvent.click(screen.getAllByRole('button', { name: /^Place at/ })[0])
    fireEvent.click(screen.getAllByRole('button', { name: /^Place at/ })[3])
    expect(screen.getAllByRole('button', { name: /^Remove Golden cup/ })).toHaveLength(1)
    expect(apply).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(apply.mock.calls[0][0]).toHaveLength(1)
  })
})
