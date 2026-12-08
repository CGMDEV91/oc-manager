// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { modelsUsed } from '../components/apps'
import { OutsideCard } from '../pages/Usage'
import type { ExternalRow, LiveAccount, Stats, Totals } from '../services/api'

afterEach(cleanup)

const stats = (external: ExternalRow[]): Stats => ({
  timezone: 'UTC', days: ['2026-12-06', '2026-12-07', '2026-12-08'], rows: [], errors_by_class: {}, limit_history: [], external,
})
const row = (day: string, client: string, provider: string, model: string, turns: number, input: number, output: number, cached = 0): ExternalRow =>
  ({ day, client, provider, model, turns, input_tokens: input, output_tokens: output, cached_tokens: cached })
const cells = (text: string) => [...screen.getByText(text).closest('tr')!.querySelectorAll('td')].map((td) => td.textContent)

describe('usage outside this app', () => {
  it('adds up the period by app, provider and model', () => {
    render(<OutsideCard period="7d" app="all" stats={stats([
      row('2026-12-06', 'claude-code', 'claude-subscription', 'claude-opus-5-5', 2, 100, 10, 1000),
      row('2026-12-08', 'claude-code', 'claude-subscription', 'claude-opus-5-5', 1, 50, 5, 500),
      row('2026-12-08', 'opencode', 'deepseek', 'deepseek-v4', 1, 7, 3),
    ])} />)
    expect(cells('claude-opus-5-5')).toEqual(['claude-opus-5-5', 'Claude Code · Claude subscription', '3', '150', '15', '1,500'])
    expect(cells('deepseek-v4')).toEqual(['deepseek-v4', 'OpenCode · deepseek', '1', '7', '3', '0'])
  })

  it('follows the app filter and the period, and shows nothing before anything was reported', () => {
    const data = stats([row('2026-12-06', 'claude-code', 'claude-subscription', 'claude-opus-5-5', 2, 100, 10),
      row('2026-12-08', 'opencode', 'deepseek', 'deepseek-v4', 1, 7, 3)])
    render(<OutsideCard period="7d" app="opencode" stats={data} />)
    expect(screen.queryByText('claude-opus-5-5')).toBeNull()
    cleanup()
    render(<OutsideCard period="quota_day" app="claude-code" stats={data} />)
    expect(screen.getByText('Nothing in this period.')).toBeTruthy()
    cleanup()
    const { container } = render(<OutsideCard period="7d" app="all" stats={stats([])} />)
    expect(container.textContent).toBe('')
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
