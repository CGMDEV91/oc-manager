// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { modelsUsed } from '../components/apps'
import { OutsideCard, Overview } from '../pages/Usage'
import type { ExternalRow, Live, LiveAccount, Stats, Totals } from '../services/api'

afterEach(cleanup)

const stats = (external: ExternalRow[]): Stats => ({
  timezone: 'UTC', days: ['2026-12-06', '2026-12-07', '2026-12-08'], rows: [], errors_by_class: {}, limit_history: [], external,
})
const row = (day: string, client: string, provider: string, model: string, turns: number, input: number, output: number, cached = 0): ExternalRow =>
  ({ day, client, provider, model, turns, input_tokens: input, output_tokens: output, cached_tokens: cached })
const cells = (text: string) => [...screen.getByText(text).closest('tr')!.querySelectorAll('td')].map((td) => td.textContent)

const claude = { client: 'claude-code' as const, source: 'claude-app' as const, title: 'Claude Code on your subscription', subtitle: 'Tokens' }

describe('usage outside this app', () => {
  it('adds up the period by provider and model, of one app only', () => {
    const data = stats([
      row('2026-12-06', 'claude-code', 'claude-subscription', 'claude-opus-5-5', 2, 100, 10, 1000),
      row('2026-12-08', 'claude-code', 'claude-subscription', 'claude-opus-5-5', 1, 50, 5, 500),
      row('2026-12-08', 'opencode', 'deepseek', 'deepseek-v4', 1, 7, 3),
    ])
    render(<OutsideCard {...claude} period="7d" stats={data} />)
    expect(cells('claude-opus-5-5')).toEqual(['claude-opus-5-5', 'Claude subscription', '3', '150', '15', '1,500'])
    expect(screen.getByText('Claude app')).toBeTruthy()
    expect(screen.queryByText('deepseek-v4')).toBeNull()
  })

  it('says when there is nothing in the period', () => {
    render(<OutsideCard {...claude} period="quota_day" stats={stats([row('2026-12-06', 'claude-code', 'claude-subscription', 'm', 1, 1, 1)])} />)
    expect(screen.getByText('Nothing in this period.')).toBeTruthy()
  })
})

describe('the Usage page: Claude and OpenCode apart', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ five_hour: { used_percentage: 21 }, seven_day: { used_percentage: 45 }, at: new Date().toISOString() }))))
  })
  afterEach(() => vi.unstubAllGlobals())

  const t = (requests: number, tokens = requests * 10): Totals => ({ requests, input_tokens: tokens, output_tokens: 0, errors: 0 })
  const per = (x: Totals) => ({ quota_day: x, '7d': x, '30d': x, all: x })
  const by = (clients: Record<string, Totals>) => ({ quota_day: clients, '7d': clients, '30d': clients, all: clients })
  const account = (id: number, display_name: string, provider: string, clients: Record<string, Totals>) => ({
    id, display_name, provider, tier: 'paid', status: 'available', enabled: true, quota_scope: 'x', models: [],
    totals: per(t(Object.values(clients).reduce((s, c) => s + c.requests, 0))), clients: by(clients),
  }) as unknown as LiveAccount
  const accounts = [
    account(1, 'Team Claude', 'anthropic', { opencode: t(4) }),
    account(2, 'My Gemini', 'gemini', { opencode: t(3) }),
    account(3, 'Router', 'openrouter', { 'claude-code': t(2) }),
  ]
  const live = { now: '', timezone: 'UTC', quota_day: { start: '', resets_at: '' }, accounts, models: [], totals: per(t(9)),
    clients: by({ opencode: t(7), 'claude-code': t(2) }) } as unknown as Live
  const data = stats([row('2026-12-08', 'claude-code', 'claude-subscription', 'claude-opus-5-5', 5, 700, 130)])
  const section = (name: string) => screen.queryByRole('region', { name })

  it('All shows both; a Claude account added here is in both, marked OpenCode Harbor', async () => {
    render(<Overview live={live} stats={data} period="quota_day" app="all" />)
    const claudeSide = section('Claude')!, openSide = section('OpenCode')!
    expect(within(claudeSide).getByText('Team Claude')).toBeTruthy()
    expect(within(openSide).getByText('Team Claude')).toBeTruthy()
    expect(within(claudeSide).getByText('Router')).toBeTruthy()          // Claude Code ran through it
    expect(within(claudeSide).queryByText('My Gemini')).toBeNull()      // only OpenCode used it
    expect(within(claudeSide).getByText('claude-opus-5-5')).toBeTruthy()
    expect(within(claudeSide).getAllByText('Claude app').length).toBe(2)
    expect(within(openSide).getAllByText('OpenCode Harbor').length).toBeGreaterThan(0)
    expect(await within(claudeSide).findByRole('meter', { name: 'Current session' })).toBeTruthy()
    expect(claudeSide.textContent).toContain('21% used · 79% left')
    expect(screen.getByLabelText('Summary').textContent).toContain('session 21% · week 45%')
  })

  it('what Claude Code ran through OpenCode Harbor has its own By account and By model, with the models used', () => {
    const nemo = { model: 'nvidia/nemotron:free', accounts: [3], totals: per(t(2)), clients: by({ 'claude-code': t(2) }) }
    const router = { ...accounts[2], models: [{ model: 'nvidia/nemotron:free', totals: per(t(2)), clients: by({ 'claude-code': t(2) }) }] } as LiveAccount
    const withModel = { ...live, accounts: [accounts[0], accounts[1], router], models: [nemo] } as unknown as Live
    render(<Overview live={withModel} stats={data} period="quota_day" app="all" />)
    const claudeSide = section('Claude')!, openSide = section('OpenCode')!
    const claudeRow = within(claudeSide).getAllByText('Router')[0].closest('tr')!
    expect(claudeRow.textContent).toContain('nvidia/nemotron:free')
    expect(within(claudeSide).getByRole('heading', { name: 'By model' })).toBeTruthy()
    expect(within(claudeSide).getAllByText('nvidia/nemotron:free').length).toBe(2)     // By account and By model
    // OpenCode lists every account; one Claude Code used says so, its numbers are in the Claude section
    const openRow = within(openSide).getAllByText('Router')[0].closest('tr')!
    expect(openRow.textContent).toContain('also Claude Code')
    expect(openRow.textContent).not.toContain('nvidia/nemotron:free')
    expect(within(openSide).getByText('nvidia/nemotron:free').closest('tr')!.textContent).toContain('also Claude Code')   // By model too
    expect(within(claudeSide).getByText('Team Claude').closest('tr')!.textContent).toContain('also OpenCode')
  })

  it('the App filter keeps only its section', () => {
    render(<Overview live={live} stats={data} period="quota_day" app="opencode" />)
    expect(section('Claude')).toBeNull()
    expect(section('OpenCode')).toBeTruthy()
    expect(screen.queryByText('claude-opus-5-5')).toBeNull()
    expect(screen.queryByText('Claude app')).toBeNull()                 // not even in the legend
    expect(screen.queryByLabelText('Summary')).toBeNull()
    cleanup()
    render(<Overview live={live} stats={data} period="quota_day" app="claude-code" />)
    expect(section('OpenCode')).toBeNull()
    expect(section('Claude')).toBeTruthy()
  })
})

describe('models an account used', () => {
  const t = (requests: number, tokens: number): Totals => ({ requests, input_tokens: tokens, output_tokens: 0, errors: 0 })
  const per = (x: Totals) => ({ quota_day: x, '7d': x, '30d': x, all: x })
  it('only the used ones, most tokens first, for the app chosen', () => {
    const a = { models: [
      { model: 'a', totals: per(t(1, 10)), clients: { quota_day: { opencode: t(1, 10) }, '7d': {}, '30d': {}, all: {} } },
      { model: 'b', totals: per(t(2, 50)), clients: { quota_day: { 'claude-code': t(2, 50) }, '7d': {}, '30d': {}, all: {} } },
      { model: 'c', totals: per(t(0, 0)) },
    ] } as unknown as Pick<LiveAccount, 'models'>
    expect(modelsUsed(a, 'quota_day').map((m) => m.model)).toEqual(['b', 'a'])
    expect(modelsUsed(a, 'quota_day', 'opencode').map((m) => m.model)).toEqual(['a'])
  })
})
