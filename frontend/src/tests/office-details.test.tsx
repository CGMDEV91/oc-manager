// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Details, { quotaText } from '../office/Details'
import { energyOf, UNKNOWN } from '../office/energy'
import { SCENES } from '../office/scenes'
import { World } from '../office/world'
import { applyInfo, fromSnapshot, stateOf, type Window } from '../office/info'
import Office, { forgetLiveOffice } from '../pages/Office'

afterEach(() => { cleanup(); forgetLiveOffice(); vi.unstubAllGlobals() })

const tokens = { input: 1, output: 2, reasoning: 0, cached: 0 }

describe('office session details', () => {
  it('follows the events, keeps the last error code and a change of model', () => {
    let s = fromSnapshot([{ session: 'a', ts: 1, busy: true, agent: 'build', provider: 'p', model: 'one', tokens, last_code: 429 }])
    expect(s.get('a')).toMatchObject({ lastCode: 429, model: 'one' })
    s = applyInfo(s, { type: 'error', session: 'a', ts: 2, code: 500 })
    expect(stateOf(s.get('a')!)).toBe('Stopped: the provider failed (500)')
    expect(stateOf(applyInfo(s, { type: 'error', session: 'a', ts: 2, code: 429, retry: true }).get('a')!)).toBe('Retrying: rate or usage limit reached (429)')
    s = applyInfo(s, { type: 'tool.start', session: 'a', ts: 3, tool: 'read' })
    s = applyInfo(s, { type: 'usage', session: 'a', ts: 4, provider: 'p', model: 'two', tokens })
    expect(s.get('a')).toMatchObject({ lastCode: 500, model: 'two', tool: 'read', error: undefined })
    expect(applyInfo(s, { type: 'session.end', session: 'a', ts: 5 }).size).toBe(0)
  })

  it('your own Claude Code: launched with Claude Code, on your Claude plan, with the model it uses', () => {
    const info = { session: 's', agent: 'build', client: 'claude-code', busy: true, provider: 'claude-subscription', model: 'claude-opus-5-5', tokens }
    render(<Details info={info} title="BUILD" model={{ known: false }} onClose={() => undefined} />)
    expect(screen.getByRole('complementary').textContent).toMatch(/NamebuildLaunched withClaude Code.*AccountYour Claude planProviderClaude subscriptionModelclaude-opus-5-5/)
  })

  it('never invents a quota', () => {
    const w: Window = { dimension: 'rpd', used: 12, limit: null, limit_source: null, percent: null, blocked_until: null }
    expect(quotaText(w)).toBe('Limit unknown (12 used)')
    expect(quotaText({ ...w, limit: 50 })).toBe('38 of 50 left')
    expect(quotaText({ ...w, limit: 10 })).toBe('0 of 10 left')
  })

  it('opens from the keyboard list in the demo, says "No data" for other models and closes with Esc', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/prefs') ? { scene: 'office', looks: {} } : { sessions: [] }))))
    HTMLCanvasElement.prototype.getContext = () => null
    render(<Office />)
    fireEvent.click(screen.getByRole('button', { name: 'Demo' }))
    fireEvent.click(await screen.findByRole('button', { name: 'BUILD', pressed: false }))
    await waitFor(() => expect(screen.getByRole('complementary').textContent).toContain('Demo account pro'))
    expect(screen.getByRole('complementary').textContent).toContain('9 of 50 left')
    expect(screen.getByRole('complementary').textContent).toContain('Input1,200')
    expect(document.activeElement?.textContent).toBe('Close')
    expect(screen.getByRole('complementary').textContent).toContain('9 of 50 leftTightest, shown as energy')
    fireEvent.click(screen.getByRole('button', { name: 'Quota used up' }))
    await waitFor(() => expect(screen.getByRole('complementary').textContent).toContain('Asleep: out of quota'))
    expect(screen.getByRole('complementary').textContent).toContain('Last error429 · rate or usage limit reached')
    fireEvent.click(screen.getByRole('button', { name: 'Quota recovered' }))
    await waitFor(() => expect(screen.getByRole('complementary').textContent).not.toContain('Asleep'))
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    await waitFor(() => expect(screen.getByRole('complementary').textContent).toContain('external-model'))
    expect(screen.getByRole('complementary').textContent).toMatch(/AccountNot managed by this app.*Providerother.*Quota leftQuotaNo data/)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('complementary')).toBeNull()
  })
})

describe('office quota as energy', () => {
  const w = (dimension: Window['dimension'], used: number, limit: number | null, blocked_until: string | null = null): Window =>
    ({ dimension, used, limit, limit_source: null, percent: null, blocked_until })
  const model = (...windows: Window[]) => ({ known: true as const, account: 'a', upstream_model: 'm', windows, blocked_until: null })

  it('shows the tightest known limit and stays grey without one', () => {
    expect(energyOf(undefined)).toBe(UNKNOWN)
    expect(energyOf({ known: false })).toBe(UNKNOWN)
    expect(energyOf(model(w('rpm', 5, null)))).toBe(UNKNOWN)
    expect(energyOf(model(w('rpm', 1, 10), w('rpd', 90, 100), w('tpm', 3, null)))).toMatchObject({ level: 'low', window: 'rpd', asleep: false })
    expect(energyOf(model(w('rpd', 10, 100)))).toMatchObject({ level: 'ok', left: 0.9 })
    // our own count reaching the limit is not a block
    expect(energyOf(model(w('rpd', 100, 100)))).toMatchObject({ level: 'critical', asleep: false })
    expect(energyOf(model(w('rpm', 1, 10), w('rpd', 3, null, '2030-01-01T00:00:00Z')))).toEqual({ level: 'critical', left: 0, window: 'rpd', asleep: true })
  })

  it.each(SCENES.map((s) => [s.id, s] as const))('%s: sleeps at its desk until the quota is back, and work still wakes it', (_, scene) => {
    const world = new World(scene, { seed: 3 })
    const run = (ms: number) => { for (let t = 0; t < ms; t += 1000 / 60) world.tick(1000 / 60) }
    const ids = ['a', 'b', 'c', 'd', 'e', 'f']
    ids.forEach((id, i) => world.apply({ type: 'session.start', session: id, ts: i }))
    ids.forEach((id) => world.setAsleep(id, true))
    run(40_000)
    for (const id of ids) {
      const c = world.chars.get(id)!
      expect([world.pose(c), c.pos], id).toEqual(['sleep', world.point(c.desk!)!.at])
    }
    world.apply({ type: 'error', session: 'a', ts: 100, code: 429 })
    run(1000)
    expect([world.pose(world.chars.get('a')!), world.chars.get('a')!.bubble?.text]).toEqual(['sleep', '429'])
    world.apply({ type: 'busy', session: 'b', ts: 101 })
    run(1000)
    expect(world.pose(world.chars.get('b')!)).toBe('sit-type')
    world.setAsleep('c', false)
    run(2000)
    expect(world.pose(world.chars.get('c')!)).not.toBe('sleep')
  })
})
