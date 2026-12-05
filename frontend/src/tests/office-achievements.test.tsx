// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Achievements, { useProgress } from '../office/Achievements'
import { isUnlocked } from '../office/unlocks'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

function Panel({ demo }: { demo: boolean }) {
  return <Achievements demo={demo} progress={useProgress()} />
}

const list = (unlocked: boolean) => ({ since: '2026-01-01', agents: [{ agent: 'build', xp: unlocked ? 60 : 10, level: unlocked ? 2 : 1, floor: unlocked ? 50 : 0, next: unlocked ? 150 : 50 }], achievements: [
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
    render(<Panel demo={false} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Achievements/ }))
    expect(screen.getByText('1 of 4')).toBeTruthy()
    now = list(true)
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(screen.getByRole('status').textContent).toBe('Achievement unlocked: Delegator · build reached level 2')
    fireEvent.click(screen.getByRole('button', { name: 'Reset progress' }))
    expect(fetch.mock.calls.every(([, init]) => init?.method !== 'DELETE')).toBe(true)
  })

  it('locks only the new rewards', () => {
    expect(isUnlocked('accessory', 'crown', 1)).toBe(true)
    expect(isUnlocked('scene', 'office', 1)).toBe(true)
    expect(isUnlocked('accessory', 'wizard', 3)).toBe(false)
    expect(isUnlocked('accessory', 'wizard', 4)).toBe(true)
  })

  it('shows example data in the demo, without a reset', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(list(false)))))
    render(<Panel demo />)
    fireEvent.click(await screen.findByRole('button', { name: /Achievements/ }))
    expect(screen.getByText('Demo: example data, not your progress.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reset progress' })).toBeNull()
  })
})
