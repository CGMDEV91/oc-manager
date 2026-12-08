// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import officeScene from '../office/scenes/office.json'
import { BACKOFF_MS, connectOffice } from '../office/stream'
import type { Scene } from '../office/types'
import { World } from '../office/world'
import Office, { forgetLiveOffice, liveOffice } from '../pages/Office'

class FakeSource {
  static all: FakeSource[] = []
  readyState = 0
  closed = false
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  private listeners: Record<string, (m: unknown) => void> = {}
  constructor(public url: string) { FakeSource.all.push(this) }
  addEventListener(type: string, fn: (m: unknown) => void) { this.listeners[type] = fn }
  send(type: string, data: unknown) { this.listeners[type]?.({ data: typeof data === 'string' ? data : JSON.stringify(data) }) }
  open() { this.readyState = 1; this.onopen?.() }
  fail(readyState: number) { this.readyState = readyState; this.onerror?.() }
  close() { this.closed = true }
}
const last = () => FakeSource.all[FakeSource.all.length - 1]

beforeEach(() => {
  FakeSource.all = []
  vi.stubGlobal('EventSource', FakeSource)
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"sessions":[]}')))  // also answers the preferences request
  HTMLCanvasElement.prototype.getContext = () => null
})
afterEach(() => { cleanup(); forgetLiveOffice(); vi.unstubAllGlobals(); vi.useRealTimers() })

const handlers = () => ({ snapshot: vi.fn(), event: vi.fn(), status: vi.fn() })

describe('office live stream', () => {
  it('passes on snapshots and events, and ignores a broken message', () => {
    const on = handlers()
    const close = connectOffice(on)
    expect(last().url).toBe('/api/office/stream')
    last().open()
    last().send('snapshot', { sessions: [] })
    last().send('office', { type: 'busy', session: 'a', ts: 1 })
    last().send('office', 'not json')
    expect(on.snapshot).toHaveBeenCalledWith([])
    expect(on.event).toHaveBeenCalledTimes(1)
    expect(on.status.mock.calls.map((c) => c[0])).toEqual(['connecting', 'live'])
    close()
    expect(last().closed).toBe(true)
  })

  it('leaves a dropped connection to the browser and reopens a closed one with backoff', async () => {
    vi.useFakeTimers()
    const on = handlers()
    const close = connectOffice(on)
    last().fail(0)                                      // the browser is already retrying
    await vi.advanceTimersByTimeAsync(20_000)
    expect(FakeSource.all).toHaveLength(1)
    for (const [i, wait] of [BACKOFF_MS[0], BACKOFF_MS[1]].entries()) {
      last().fail(2)
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(FakeSource.all).toHaveLength(i + 1)
      await vi.advanceTimersByTimeAsync(5)
      expect(FakeSource.all).toHaveLength(i + 2)
    }
    expect(on.status).toHaveBeenLastCalledWith('reconnecting')
    last().fail(2)
    close()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeSource.all).toHaveLength(3)
  })

  it('a snapshot adds, updates and removes characters', () => {
    const lines: string[] = []
    const w = new World(officeScene as Scene, { seed: 1, narrate: (t) => lines.push(t) })
    const run = (ms: number) => { for (let t = 0; t < ms; t += 1000 / 60) w.tick(1000 / 60) }
    w.apply({ type: 'session.start', session: 'gone', ts: 1, agent: 'plan' })
    w.apply({ type: 'wait.permission', session: 'gone', ts: 2 })
    w.sync([
      { session: 'child', ts: 10, busy: false, parent: 'main', agent: 'general' },
      { session: 'main', ts: 10, busy: true, tool: 'read', agent: 'build', error: { code: 429, retry: true } },
    ])
    const main = w.chars.get('main')!
    expect(main.act.work).toBe('reading')
    expect(main.act.error).toEqual({ code: '429', retry: true })
    expect(w.chars.get('gone')!.act.ended).toBe(true)
    run(30_000)
    expect(w.chars.has('gone')).toBe(false)
    // The server restarted and forgot everything, then the same session shows up again.
    w.sync([{ session: 'main', ts: 20, busy: false, agent: 'build' }])
    expect(main.act.work).toBeNull()
    expect(main.act.error).toBeNull()
    w.apply({ type: 'busy', session: 'main', ts: 21 })
    expect(main.act.work).toBe('working')
    // Only the one that arrived live is announced: a snapshot is the past.
    expect(lines.filter((l) => l.includes('JOINED'))).toHaveLength(1)
  })

  it('a session already working when the page opens shows at its desk, not walking in from the door', () => {
    const w = new World(officeScene as Scene, { seed: 1 })
    w.sync([{ session: 'main', ts: 10, busy: true, tool: 'edit', agent: 'build' }])
    const main = w.chars.get('main')!
    const desk = (officeScene as Scene).points.find((p) => p.id === main.desk)!
    expect(main.pos).toEqual(desk.at)
    expect(main.alpha).toBe(1)
    expect(main.pos).not.toEqual((officeScene as Scene).door)
    for (let t = 0; t < 2000; t += 1000 / 60) w.tick(1000 / 60)
    expect(main.pos).toEqual(desk.at)   // it stays and works
    expect(main.job?.intent).toBe('work')
  })

  it('the page starts live, counts sessions, and switches to the demo', () => {
    render(<Office />)
    expect(screen.getByRole('status').textContent).toBe('Connecting…')
    expect(screen.queryByText('Test activity')).toBeNull()
    act(() => last().open())
    expect(screen.getByRole('status').textContent).toBe('Live · no activity yet')
    act(() => last().send('snapshot', { sessions: [{ session: 'a', ts: 1, busy: true }] }))
    expect(screen.getByRole('status').textContent).toBe('Live · 1 session')
    fireEvent.click(screen.getByRole('button', { name: 'Demo' }))
    expect(last().closed).toBe(true)
    expect(screen.getByText('Test activity')).toBeTruthy()
  })

  it('switches to the demo while live agents with a model are working (it went blank)', () => {
    render(<Office />)
    act(() => last().open())
    act(() => last().send('snapshot', { sessions: [{ session: 'a', ts: 1, busy: true, agent: 'build', provider: 'fam-gemini', model: 'gemini-pro' }] }))
    fireEvent.click(screen.getByRole('button', { name: 'BUILD' }))
    fireEvent.click(screen.getByRole('button', { name: 'Demo' }))
    expect(screen.getByText('Test activity')).toBeTruthy()
    expect(screen.queryByText('Close')).toBeNull()   // the live details are not left open over the demo
    fireEvent.click(screen.getByRole('button', { name: 'Live' }))
    expect(screen.getByRole('status')).toBeTruthy()
  })
})

describe('going to another page and back', () => {
  it('finds the same office: agents stay where they were and nobody walks in again', async () => {
    const session = { session: 'a', agent: 'build', ts: 1, busy: true, tool: 'edit' }
    const first = render(<Office />)
    await act(async () => { last().open(); last().send('snapshot', { sessions: [session] }) })
    const office = liveOffice()!
    const agent = office.world.chars.get('a')!
    agent.pos = { x: 3, y: 4 }   // wherever it had got to, at its desk for example
    first.unmount()
    render(<Office />)
    await act(async () => { last().open(); last().send('snapshot', { sessions: [session] }) })
    expect(liveOffice()).toBe(office)
    expect(office.world.chars.get('a')).toBe(agent)
    expect(agent.pos).toEqual({ x: 3, y: 4 })
  })
})

describe('a page that fails', () => {
  it('shows a message with a way back instead of an empty screen', async () => {
    const { PageGuard } = await import('../components/PageGuard')
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let broken = true
    const Boom = () => { if (broken) throw new Error('kaboom'); return <p>fine</p> }
    render(<PageGuard><Boom /></PageGuard>)
    expect(screen.getByRole('alert').textContent).toContain('kaboom')
    broken = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('fine')).toBeTruthy()
    quiet.mockRestore()
  })
})
