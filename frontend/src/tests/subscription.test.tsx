// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SubscriptionCard } from '../pages/Usage'
import type { Stats } from '../services/api'

afterEach(cleanup)

const stats = (subscription: Stats['subscription']): Stats => ({
  timezone: 'UTC', days: ['2026-12-06', '2026-12-07', '2026-12-08'], rows: [], errors_by_class: {}, limit_history: [], subscription,
})

describe('your Claude subscription', () => {
  it('adds up the turns of the period by model', () => {
    render(<SubscriptionCard period="7d" stats={stats([
      { day: '2026-12-06', model: 'claude-opus-5-5', turns: 2, input_tokens: 100, output_tokens: 10, cached_tokens: 1000 },
      { day: '2026-12-08', model: 'claude-opus-5-5', turns: 1, input_tokens: 50, output_tokens: 5, cached_tokens: 500 },
      { day: '2026-12-08', model: 'claude-sonnet-5-5', turns: 1, input_tokens: 7, output_tokens: 3, cached_tokens: 0 },
    ])} />)
    const opus = screen.getByText('claude-opus-5-5').closest('tr')!
    expect([...opus.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['claude-opus-5-5', '3', '150', '15', '1,500'])
    expect(screen.getByText('claude-sonnet-5-5')).toBeTruthy()
  })

  it('today only counts today, and nothing is shown before anything was reported', () => {
    render(<SubscriptionCard period="quota_day" stats={stats([
      { day: '2026-12-06', model: 'claude-opus-5-5', turns: 2, input_tokens: 100, output_tokens: 10, cached_tokens: 0 },
    ])} />)
    expect(screen.getByText('No turns in this period.')).toBeTruthy()
    cleanup()
    const { container } = render(<SubscriptionCard period="7d" stats={stats([])} />)
    expect(container.textContent).toBe('')
  })
})
