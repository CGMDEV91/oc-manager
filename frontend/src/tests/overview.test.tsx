// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Summary from '../pages/Summary'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const zero = { requests: 0, input_tokens: 0, output_tokens: 0, errors: 0 }
const totals = (t: typeof zero) => ({ quota_day: t, '7d': t, '30d': t, all: t })
const window = (used: number, limit: number | null) => ({ dimension: 'rpd', window: 'quota_day', used, limit, limit_source: limit ? 'provider' : null,
  percent: limit ? (used * 100) / limit : null, resets_at: '2026-12-10T00:00:00Z', blocked_until: null })
const account = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id, provider: 'openrouter', display_name: name, slug: name.toLowerCase(), key_hint: '…0001', project_id: null, quota_scope: `s${id}`, tier: 'free',
  enabled: true, status: 'available', last_used_at: null, last_error: null, last_error_class: null, recovery_at: null, recovery_estimated: false,
  models: [{ model: 'm:free', aliases: ['a'], windows: [window(7, 50)], totals: totals(zero) }], totals: totals(zero), ...extra,
})
const ext = (client: string, provider: string, model: string, input: number, output: number, turns = 1) =>
  ({ day: '2026-12-09', client, provider, model, turns, input_tokens: input, output_tokens: output, cached_tokens: 0 })

let routes: Record<string, unknown>
beforeEach(() => {
  routes = {
    '/api/usage/live': { now: '2026-12-09T10:00:00Z', timezone: 'UTC', quota_day: { start: '2026-12-09T00:00:00Z', resets_at: '2026-12-10T00:00:00Z' },
      totals: totals({ requests: 10, input_tokens: 1000, output_tokens: 500, errors: 2 }), models: [],
      accounts: [account(1, 'Older', { last_used_at: '2026-12-01T10:00:00+00:00' }), account(2, 'Never'),
        account(3, 'Latest', { last_used_at: '2026-12-09T09:00:00+00:00', totals: totals({ requests: 7, input_tokens: 4000, output_tokens: 500, errors: 0 }) })] },
    '/api/stats': { timezone: 'UTC', days: ['2026-12-08', '2026-12-09'], rows: [], errors_by_class: {}, limit_history: [],
      external: [ext('claude-code', 'claude-subscription', 'claude-opus-5-5', 20_000, 3_000, 4), ext('codex', 'chatgpt-subscription', 'gpt-5.5-codex', 6_000, 1_000, 2),
        ext('opencode', 'qwen', 'qwen3-coder', 500, 100)] },
    '/api/aliases': [{ id: 1, account_id: 1, enabled: true }, { id: 3, account_id: 3, enabled: true }],
    '/api/office/claude-limits': { five_hour: { used_percentage: 45, resets_at: 1796850000 }, seven_day: { used_percentage: 21 }, at: '2026-12-09T08:00:00+00:00' },
    '/api/office/codex-limits': { five_hour: { used_percentage: 30, window_minutes: 300 }, seven_day: { used_percentage: 8, window_minutes: 10080 }, at: '2026-12-09T09:30:00+00:00' },
  }
  vi.stubGlobal('fetch', async (url: string) => {
    const path = url.split('?')[0]
    return path in routes ? Response.json(routes[path]) : Response.json({ detail: 'nf' }, { status: 404 })
  })
})

describe('the overview covers every app', () => {
  it('adds up what OC Manager proxied and what Claude Code and Codex used on their own plans', async () => {
    render(<Summary />)
    await screen.findByText('Latest')
    // 10 proxied + 4 + 2 + 1 turns; 1500 proxied + 23000 + 7000 + 600 tokens (the exact figure is the tile's title).
    expect(screen.getByTitle('17')).toBeTruthy()
    expect(screen.getByTitle('32,100')).toBeTruthy()
    expect(screen.getAllByText('today, all apps').length).toBe(2)
    expect(screen.getByText('today, OC Manager')).toBeTruthy()   // errors are only the proxy's
  })

  it('shows Claude Code and Codex with their plan windows and the models used today', async () => {
    render(<Summary />)
    await screen.findByText('Latest')
    expect(screen.getByRole('meter', { name: 'Current session, Claude' }).getAttribute('aria-valuenow')).toBe('45')
    expect(screen.getByRole('meter', { name: 'This week, Claude' }).getAttribute('aria-valuenow')).toBe('21')
    expect(screen.getByRole('meter', { name: '5-hour session, Codex' }).getAttribute('aria-valuenow')).toBe('30')   // named by its length
    expect(screen.getByRole('meter', { name: 'This week, Codex' }).getAttribute('aria-valuenow')).toBe('8')
    expect(screen.getByText('claude-opus-5-5')).toBeTruthy()
    expect(screen.getByText('gpt-5.5-codex')).toBeTruthy()
    expect(screen.getByText('qwen3-coder')).toBeTruthy()   // OpenCode's own providers
    expect(screen.getByText('Claude app')).toBeTruthy()
    expect(screen.getByText('Codex app')).toBeTruthy()
  })

  it('puts what was used last first: the blocks, and the accounts inside OpenCode', async () => {
    render(<Summary />)
    await screen.findByText('Latest')
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    // Codex 09:30, then OpenCode 09:00, then Claude 08:00.
    expect(titles.filter((t) => ['Claude Code', 'Codex', 'OpenCode'].includes(t ?? ''))).toEqual(['Codex', 'OpenCode', 'Claude Code'])
    expect(screen.getAllByText(/^(Older|Never|Latest)$/).map((e) => e.textContent)).toEqual(['Latest', 'Older', 'Never'])
  })

  it('one thin row per account: provider, quota bar, today and last use, and no list of models', async () => {
    render(<Summary />)
    const row = (await screen.findByLabelText('Latest: usage and limits')) as HTMLAnchorElement
    expect(row.getAttribute('href')).toBe('#usage/3')
    expect(within(row).getByText('OpenRouter · free')).toBeTruthy()
    expect(within(row).getByRole('meter').getAttribute('aria-valuenow')).toBe('14')
    expect(within(row).getByText(/requests ·/).textContent).toContain('7')
    expect(row.textContent).not.toMatch(/Models in OpenCode|Used today|m:free/)
    expect(within(screen.getByLabelText('Never: usage and limits')).getByText('Never used')).toBeTruthy()
    expect(within(screen.getByLabelText('Never: usage and limits')).getByText('No model yet')).toBeTruthy()
    expect(within(row).queryByText('No model yet')).toBeNull()
  })

  it('says how to connect Claude Code and Codex when they have sent nothing, and warns about an account in trouble', async () => {
    routes['/api/office/claude-limits'] = null
    routes['/api/office/codex-limits'] = null
    routes['/api/stats'] = { timezone: 'UTC', days: ['2026-12-09'], rows: [], errors_by_class: {}, limit_history: [], external: [] }
    const live = routes['/api/usage/live'] as { accounts: unknown[] }
    live.accounts = [account(1, 'Blocked', { status: 'limited' })]
    render(<Summary />)
    await screen.findByText('Blocked')
    // In the two blocks (the help panel names the commands too).
    expect(screen.getAllByText('oc-manager claude limits install').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('oc-manager codex office install').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Needs attention')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Blocked: limited/ }).getAttribute('href')).toBe('#usage/1')
  })
})
