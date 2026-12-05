// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { hasGlyph } from '../office/art/font'
import { cardData, type Week } from '../office/week'
import WeekCard from '../office/WeekCard'

afterEach(cleanup)

const week: Week = {
  from: '2026-01-05', to: '2026-01-11', tools: 10, skills: 1, subagents: 2, turns: 3, active_days: 4,
  agents: [{ agent: 'secret-client-bot', xp: 40 }],
  favourites: [{ tool: 'acme_get_issue', count: 9 }, { tool: 'read', count: 4 }],
  achievements: ['First steps', 'Delegator', 'Finisher', 'Survived a 429', 'Full house'],
}

describe('weekly summary', () => {
  it('keeps your own names out unless asked', () => {
    const hidden = cardData(week, false)
    expect([hidden.agentName, hidden.tool]).toEqual(['Custom agent', 'read (4)'])
    expect(JSON.stringify({ ...hidden, agent: null })).not.toMatch(/secret|acme/)
    expect(cardData(week, true).agentName).toBe('secret-client-')
    expect(cardData(week, true).tool).toBe('acme_get_issue (9)')
  })

  it('writes only with letters the pixel font has, and shortens a long list', () => {
    const data = cardData(week, true)
    expect(data.achievements).toEqual(['First steps', 'Delegator', 'Finisher', '+2 more'])
    const text = [data.range, data.agentName, data.tool, ...data.rows.flat(), ...data.achievements].join('')
    expect([...text].filter((c) => !hasGlyph(c))).toEqual([])
    expect(cardData({ ...week, agents: [], favourites: [], achievements: [] }, false)).toMatchObject({ agentName: 'Nobody yet', tool: '-' })
  })

  it('describes the card in words and offers the download', () => {
    HTMLCanvasElement.prototype.getContext = () => null
    render(<WeekCard week={week} looks={{}} demo={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Weekly summary' }))
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Custom agent, 40 XP')
    expect(screen.getByRole('button', { name: 'Download PNG' })).toBeTruthy()
  })
})
