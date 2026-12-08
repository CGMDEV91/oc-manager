// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PlanMeters, resetText } from '../components/claudePlan'
import Details from '../office/Details'

afterEach(cleanup)

const at = (d: Date) => Math.round(d.getTime() / 1000)

describe('your Claude plan limits', () => {
  it('says when each window resets, like Claude does', () => {
    const now = new Date(2026, 11, 8, 10, 0).getTime()
    expect(resetText(at(new Date(2026, 11, 8, 14, 50)), now)).toBe('Resets at 2:50 PM')
    expect(resetText(at(new Date(2026, 11, 13, 17, 0)), now)).toBe('Resets Sunday 5:00 PM')
    expect(resetText(at(new Date(2026, 11, 8, 9, 0)), now)).toMatch(/^Has reset since/)
    expect(resetText(undefined, now)).toBe('Reset time unknown')
  })

  it('shows the session and the week as meters, and in the details of a session on the plan', () => {
    const limits = { five_hour: { used_percentage: 9 }, seven_day: { used_percentage: 41 }, at: new Date().toISOString() }
    render(<PlanMeters limits={limits} />)
    expect(screen.getByRole('meter', { name: 'Current session' }).getAttribute('aria-valuenow')).toBe('9')
    expect(screen.getByRole('meter', { name: 'This week' }).getAttribute('aria-valuenow')).toBe('41')
    expect(screen.getByText(/59% left/)).toBeTruthy()
    expect(screen.getByText(/Read just now/)).toBeTruthy()
    cleanup()
    const info = { session: 's', agent: 'build', client: 'claude-code', busy: false, provider: 'claude-subscription', model: 'claude-opus-5-5' }
    render(<Details info={info} title="BUILD" model={{ known: false }} plan={limits} onClose={() => undefined} />)
    expect(screen.getByRole('meter', { name: 'This week' })).toBeTruthy()
    cleanup()
    render(<Details info={{ ...info, provider: 'claude-api' }} title="BUILD" model={{ known: false }} plan={limits} onClose={() => undefined} />)
    expect(screen.queryByRole('meter')).toBeNull()
  })
})
