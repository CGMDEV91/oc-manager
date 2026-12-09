// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SHEET, defaultLook, facingOf, fits, layersOf, normalLook, paletteOf, toggle, validateSheet, type Accessory, type Sheet } from '../office/art/sprites'
import { hexToHsv, hsvToHex } from '../office/ColourPicker'
import { Grid } from '../office/grid'
import { SCENES } from '../office/scenes'
import { World } from '../office/world'
import Office, { forgetLiveOffice, liveOffice } from '../pages/Office'

afterEach(() => { cleanup(); forgetLiveOffice(); vi.unstubAllGlobals() })

describe('office scenes', () => {
  it.each(SCENES.map((s) => [s.id, s] as const))('%s: complete, and every point can be reached from the door', (_, scene) => {
    const grid = new Grid(scene)
    expect(scene.tiles.map((r) => r.length)).toEqual(Array(10).fill(15))
    const count = (kind: string) => scene.points.filter((p) => p.kind === kind).length
    expect([count('pc'), count('drawer'), count('coffee'), count('sofa'), count('chat')]).toEqual([6, 1, 1, 2, 2])
    expect(count('plant')).toBeGreaterThanOrEqual(1)
    for (const p of scene.points) {
      expect(grid.isBlocked(p.at), `${p.id} is blocked`).toBe(false)
      expect(grid.path(scene.door, p.at, () => false), `${p.id} unreachable`).not.toBeNull()
    }
    for (const p of scene.points.filter((x) => x.kind === 'pc'))
      expect(scene.furniture.some((f) => f.kind === 'desk' && f.x === p.at.x && f.y === p.at.y - 1), `${p.id} has no desk`).toBe(true)
  })

  it.each(SCENES.map((s) => [s.id, s] as const))('%s: six busy agents all reach their PC', (_, scene) => {
    const w = new World(scene, { seed: 4 })
    const ids = ['a', 'b', 'c', 'd', 'e', 'f']
    ids.forEach((id, i) => { w.apply({ type: 'session.start', session: id, ts: i, agent: id }); w.apply({ type: 'busy', session: id, ts: i + 10 }) })
    for (let t = 0; t < 40_000; t += 1000 / 60) w.tick(1000 / 60)
    for (const id of ids) {
      const c = w.chars.get(id)!
      expect(c.pos, id).toEqual(w.point(c.desk!)!.at)
    }
  })
})

describe('office scenes under load', () => {
  it.each(SCENES.map((s) => [s.id, s] as const))('%s: random activity never stacks or traps characters', (_, scene) => {
    for (let seed = 1; seed <= 600; seed++) {
      const w = new World(scene, { seed })
      const ids = ['a', 'b', 'c', 'd', 'e', 'f']
      let ts = 0
      const send = (type: Parameters<World['apply']>[0]['type'], session: string) => w.apply({ type, session, ts: ++ts, code: 500, tool: 'read' })
      const run = (ms: number) => {
        for (let t = 0; t < ms; t += 1000 / 60) {
          w.tick(1000 / 60)
          // People walking pass by others; nobody stops on a tile someone else stands on.
          const at = [...w.chars.values()].filter((c) => !c.next && c.job?.stage !== 'walk').map((c) => `${c.pos.x},${c.pos.y}`)
          if (new Set(at).size !== at.length) throw new Error(`seed ${seed}: two characters on one tile `)
        }
      }
      ids.forEach((id) => send('session.start', id))
      const types = ['busy', 'idle', 'skill.start', 'idle', 'tool.start', 'wait.permission', 'wait.done', 'error'] as const
      for (let step = 0; step < 48; step++) { send(types[(step * 5 + seed) % types.length], ids[(step * seed) % 6]); run(600) }
      ids.forEach((id) => { send('wait.done', id); send('busy', id) })
      run(30_000)
      for (const id of ids) expect(w.chars.get(id)!.pos, `seed ${seed}: ${id}`).toEqual(w.point(w.chars.get(id)!.desk!)!.at)
    }
  }, 30_000)
})

describe('office looks and sheets', () => {
  it('draws hair and accessory over the body, facing the right way', () => {
    const look = { ...defaultLook('build'), hairStyle: 'long' as const, accessory: 'cap' as const }
    expect(layersOf('type-a', look)).toEqual([DEFAULT_SHEET.frames['type-a'], DEFAULT_SHEET.layers['long-up'], DEFAULT_SHEET.layers['cap-up']])
    expect(layersOf('stand-down', { ...look, hairStyle: 'short', accessory: 'none' })).toHaveLength(1)
    expect([facingOf('walk-left-1'), facingOf('sit-front'), facingOf('walk-up-0')]).toEqual(['left', 'down', 'up'])
  })

  it('wears several accessories, one per place, and costumes cover what is under them', () => {
    expect(toggle(['cap', 'glasses'], 'beanie')).toEqual(['glasses', 'beanie'])   // same place: replaced
    expect(toggle(['crown'], 'headphones')).toEqual(['headphones'])                // clash: the crown goes
    expect(toggle(['tie', 'glasses'], 'glasses')).toEqual(['tie'])
    expect(fits('headphones', ['cap', 'tie'])).toBe(true)
    expect(fits('cap', ['glasses'], 'cowboy')).toBe(false)
    const old = normalLook({ ...defaultLook('x'), accessory: 'beard' })
    expect([old.beard, old.accessories, old.costume, old.eyes]).toEqual(['full', [], 'none', '#1d1628'])
    const L = DEFAULT_SHEET.layers
    const look = { ...defaultLook('x'), hairStyle: 'long' as const, beard: 'goatee' as const, accessories: ['cap', 'tie', 'glasses'] as Accessory[] }
    expect(layersOf('stand-down', look).slice(1)).toEqual([L['long-down'], L['tie-down'], L['goatee-down'], L['glasses-down'], L['cap-down']])
    // An astronaut hides hair and beard, and no accessory goes under the helmet.
    expect(layersOf('stand-down', { ...look, costume: 'astronaut' }).slice(1)).toEqual([L['astronaut-down']])
    expect(paletteOf({ ...look, costume: 'frog' }).t).toBe('#4caf68')
  })

  it('accepts another sheet with the same names, with no code change', () => {
    // Plain data, as it would come from a JSON file: the same names, different pixels.
    const other: Sheet = JSON.parse(JSON.stringify({ ...DEFAULT_SHEET, id: 'robots' }))
    other.frames['stand-down'] = other.frames['stand-down'].map((r) => r.replace(/h/g, 't'))
    expect(validateSheet(other)).toEqual([])
    expect(layersOf('stand-down', defaultLook('x'), other)[0]).toBe(other.frames['stand-down'])
    delete other.frames['type-a']
    other.layers['cap-down'] = ['bad']
    expect(validateSheet(other).join()).toContain('type-a: missing')
    expect(validateSheet(other).join()).toContain('cap-down row 0')
  })
})

describe('office preferences', () => {
  it('loads the saved scene and look, and saves changes', async () => {
    const saved = { scene: 'night', looks: { build: { ...defaultLook('build'), accessory: 'cap' } } }
    const writes: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') writes.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(url.endsWith('/prefs') ? saved : url.endsWith('/agents') ? { agents: ['architect', 'build'] } : { sessions: [] }))
    }))
    HTMLCanvasElement.prototype.getContext = () => null
    render(<Office />)
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Scene' }).textContent).toContain('Night shift'))
    expect(screen.queryByRole('tablist', { name: 'Parts' })).toBeNull()  // collapsed by default
    fireEvent.click(screen.getByRole('button', { name: 'Customize agents' }))
    expect(screen.getByRole('button', { name: 'architect' })).toBeTruthy()  // custom agent reported by OpenCode
    fireEvent.click(screen.getByRole('button', { name: 'build' }))
    expect(screen.getByRole('button', { name: 'build' }).getAttribute('aria-pressed')).toBe('true')
    // A look saved with one accessory (before 0.7) shows it worn; a second place adds to it.
    fireEvent.click(screen.getByRole('tab', { name: 'Accessories' }))
    expect(screen.getByRole('button', { name: 'Cap' }).getAttribute('aria-pressed')).toBe('true')
    const apply = screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement
    expect(apply.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Headphones' }))
    expect((screen.getByRole('button', { name: 'Crown' }) as HTMLButtonElement).disabled).toBe(true)   // does not fit over headphones
    expect(screen.getByRole('button', { name: 'Halo, unlocks at level 6' })).toHaveProperty('disabled', true)   // earned later, shown locked
    fireEvent.click(screen.getByRole('tab', { name: 'Outfit' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Top 3' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Hair' }))
    // The colour picker floats over the page (in <body>, outside the panel) and closes with Escape.
    fireEvent.click(screen.getByRole('button', { name: 'Hair and beard: custom colour' }))
    const picker = screen.getByRole('dialog', { name: 'Hair and beard: custom colour' })
    expect(picker.parentElement).toBe(document.body)
    expect(screen.getByRole('tabpanel').contains(picker)).toBe(false)
    fireEvent.change(screen.getByRole('textbox', { name: 'Hair and beard hex value' }), { target: { value: '#12AB9F' } })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Unsaved changes')).toBeTruthy()
    await new Promise((r) => setTimeout(r, 600))
    expect(writes).toHaveLength(0)  // nothing is saved before Apply
    fireEvent.click(screen.getByRole('combobox', { name: 'Scene' }))
    fireEvent.click(screen.getByRole('option', { name: 'Rooftop garden' }))
    await waitFor(() => expect(writes).toHaveLength(1), { timeout: 3000 })
    expect(writes[0]).toMatchObject({ scene: 'garden', looks: saved.looks })  // the draft stays out
    fireEvent.click(apply)
    await waitFor(() => expect(writes).toHaveLength(2), { timeout: 3000 })
    expect(writes[1].scene).toBe('garden')
    expect(writes[1].looks.build).toMatchObject({ top: '#4caf68', hair: '#12ab9f', accessories: ['cap', 'headphones'], beard: 'none', costume: 'none' })
    expect(writes[1].looks.build).not.toHaveProperty('accessory')
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(apply.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))
    fireEvent.click(apply)
    await waitFor(() => expect(writes).toHaveLength(3), { timeout: 3000 })
    expect(writes[2].looks).toEqual({})
  })
})

describe('office agent list', () => {
  it('picks up agents reported after the page was opened', async () => {
    let agents: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
      url.endsWith('/prefs') ? { scene: 'office', looks: {} } : url.endsWith('/agents') ? { agents } : { sessions: [] }))))
    HTMLCanvasElement.prototype.getContext = () => null
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<Office />)
      fireEvent.click(await screen.findByRole('button', { name: 'Customize agents' }))
      agents = ['architect', 'build']
      await vi.advanceTimersByTimeAsync(11_000)
      expect(screen.getByRole('button', { name: 'architect' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'review' })).toBeNull()  // the generic list is gone
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('office colour picker', () => {
  it('converts both ways without drifting', () => {
    for (const hex of ['#000000', '#ffffff', '#d9524f', '#4d7fd8', '#4caf68', '#12ab9f', '#808080'])
      expect(hsvToHex(hexToHsv(hex))).toBe(hex)
  })

  it('Demo never saves: Live keeps its own room, looks and pet name', async () => {
    const saved = { scene: 'night', looks: {}, pet: true, petKind: 'cat', petName: 'Michi' }
    const writes: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') writes.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(url.endsWith('/prefs') ? saved : url.endsWith('/agents') ? { agents: ['build'] } : { sessions: [] }))
    }))
    HTMLCanvasElement.prototype.getContext = () => null
    localStorage.removeItem('ocm-office-view')
    render(<Office />)
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Scene' }).textContent).toContain('Night shift'))
    fireEvent.click(screen.getByRole('button', { name: 'Demo' }))
    fireEvent.click(screen.getByRole('combobox', { name: 'Scene' }))
    fireEvent.click(screen.getByRole('option', { name: 'Rooftop garden' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Calm mode' }))
    await new Promise((r) => setTimeout(r, 700))
    expect(writes).toHaveLength(0)
    expect(localStorage.getItem('ocm-office-view') ?? '').not.toContain('"calm":true')
    fireEvent.click(screen.getByRole('button', { name: 'Live' }))
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Scene' }).textContent).toContain('Night shift'))
    expect((screen.getByRole('checkbox', { name: 'Calm mode' }) as HTMLInputElement).checked).toBe(false)
    expect(writes).toHaveLength(0)
  })

  it('Demo starts from the factory office every time, and Live and Demo never see each other', async () => {
    const saved = { scene: 'night', looks: {}, pet: true, petKind: 'cat', petName: 'Michi' }
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      new Response(JSON.stringify(url.endsWith('/prefs') ? saved : url.endsWith('/agents') ? { agents: ['build'] } : { sessions: [] }))))
    HTMLCanvasElement.prototype.getContext = () => null
    localStorage.setItem('ocm-office-view', JSON.stringify({ time: 'now', words: true, calm: true }))
    const scene = () => screen.getByRole('combobox', { name: 'Scene' }).textContent
    const calm = () => (screen.getByRole('checkbox', { name: 'Calm mode' }) as HTMLInputElement).checked
    render(<Office />)
    await waitFor(() => expect(scene()).toContain('Night shift'))
    const live = liveOffice() as any
    // Live's room and view do not follow into Demo.
    fireEvent.click(screen.getByRole('button', { name: 'Demo' }))
    expect(scene()).not.toContain('Night shift')
    expect(scene()).toContain('Office')
    expect(calm()).toBe(false)
    // What is tried in Demo stays there, and the kept Live office never gets a Demo room.
    fireEvent.click(screen.getByRole('combobox', { name: 'Scene' }))
    fireEvent.click(screen.getByRole('option', { name: 'Rooftop garden' }))
    expect(live.scene.id).toBe('night')
    expect(live.pendingScene).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Live' }))
    await waitFor(() => expect(scene()).toContain('Night shift'))
    expect(calm()).toBe(true)
    expect(liveOffice()).toBe(live)
    expect(live.pendingScene).toBeNull()
    // Back in Demo: the factory office again, nothing remembered from the last visit.
    fireEvent.click(screen.getByRole('button', { name: 'Demo' }))
    expect(scene()).toContain('Office')
    expect(scene()).not.toContain('Rooftop')
    localStorage.removeItem('ocm-office-view')
  })
})

describe('random look', () => {
  it('only uses parts the level has earned, and accessories that go together', async () => {
    const { randomLook } = await import('../office/LookEditor')
    const { fits, normalLook } = await import('../office/art/sprites')
    const base = normalLook(defaultLook('build'))
    let seed = 1
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
    for (let i = 0; i < 300; i++) {
      const look = randomLook(base, 1, rnd)
      expect(['afro', 'braids']).not.toContain(look.hairStyle)
      expect(look.accessories.some((a) => ['flower', 'wizard', 'halo'].includes(a))).toBe(false)
      for (const a of look.accessories) expect(fits(a, look.accessories, look.costume)).toBe(true)
    }
  })
})
