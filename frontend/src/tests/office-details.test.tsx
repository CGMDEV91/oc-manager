// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { quotaText } from '../office/Details'
import { applyInfo, fromSnapshot, stateOf, type Window } from '../office/info'
import Office from '../pages/Office'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const tokens = { input: 1, output: 2, reasoning: 0, cached: 0 }

describe('office session details', () => {
  it('follows the events, keeps the last error code and a change of model', () => {
    let s = fromSnapshot([{ session: 'a', ts: 1, busy: true, agent: 'build', provider: 'p', model: 'one', tokens, last_code: 429 }])
    expect(s.get('a')).toMatchObject({ lastCode: 429, model: 'one' })
    s = applyInfo(s, { type: 'error', session: 'a', ts: 2, code: 500 })
    expect(stateOf(s.get('a')!)).toBe('Stopped by an error')
    s = applyInfo(s, { type: 'tool.start', session: 'a', ts: 3, tool: 'read' })
    s = applyInfo(s, { type: 'usage', session: 'a', ts: 4, provider: 'p', model: 'two', tokens })
    expect(s.get('a')).toMatchObject({ lastCode: 500, model: 'two', tool: 'read', error: undefined })
    expect(applyInfo(s, { type: 'session.end', session: 'a', ts: 5 }).size).toBe(0)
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
    await waitFor(() => expect(screen.getByRole('complementary').textContent).toContain('Demo account A'))
    expect(screen.getByRole('complementary').textContent).toContain('9 of 50 left')
    expect(screen.getByRole('complementary').textContent).toContain('1,200 in')
    expect(document.activeElement?.textContent).toBe('Close')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    await waitFor(() => expect(screen.getByRole('complementary').textContent).toContain('other/external-model'))
    expect(screen.getByRole('complementary').textContent).toMatch(/AccountNo data.*Quota leftNo data/)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('complementary')).toBeNull()
  })
})
