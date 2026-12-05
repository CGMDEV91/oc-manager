// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Achievements from '../office/Achievements'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

const list = (unlocked: boolean) => ({ since: '2026-01-01', achievements: [
  { id: 'a', title: 'First steps', description: 'Use a tool', goal: 1, value: 1, unlocked_at: '2026-01-01T00:00:00' },
  { id: 'b', title: 'Delegator', description: 'First subagent', goal: 4, value: unlocked ? 4 : 1, unlocked_at: unlocked ? '2026-01-02T00:00:00' : null },
] })

describe('office achievements', () => {
  it('announces only new ones and resets after a confirmation', async () => {
    vi.useFakeTimers()
    let now = list(false)
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(now)))
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('confirm', vi.fn(() => false))
    render(<Achievements demo={false} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Achievements/ }))
    expect(screen.getByRole('list').textContent).toContain('1 of 4')
    now = list(true)
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(screen.getByRole('status').textContent).toBe('Achievement unlocked: Delegator')
    fireEvent.click(screen.getByRole('button', { name: 'Reset progress' }))
    expect(fetch.mock.calls.every(([, init]) => init?.method !== 'DELETE')).toBe(true)
  })

  it('shows example data in the demo, without a reset', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(list(false)))))
    render(<Achievements demo />)
    fireEvent.click(await screen.findByRole('button', { name: /Achievements/ }))
    expect(screen.getByText('Demo: example data, not your progress.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reset progress' })).toBeNull()
  })
})
