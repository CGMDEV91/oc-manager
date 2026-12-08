// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { hasGlyph } from '../office/art/font'
import { agentCardData, cardData, rarityOf, type Week } from '../office/week'
import WeekCard from '../office/WeekCard'

afterEach(cleanup)

const week: Week = {
  from: '2026-01-05', to: '2026-01-11', tools: 10, skills: 1, subagents: 2, turns: 3, active_days: 4,
  agents: [{ agent: 'secret-client-bot', xp: 40, tools: 8, turns: 3, active_days: 2 }, { agent: 'plan', xp: 5 }],
  favourites: [{ tool: 'acme_get_issue', count: 9 }, { tool: 'read', count: 4 }],
  achievements: ['First steps', 'Delegator', 'Finisher', 'Survived a 429', 'Full house'],
}

describe('weekly summary', () => {
  it('keeps your own names out unless asked', () => {
    const hidden = cardData(week, false)
    expect([hidden.agentName, hidden.tool]).toEqual(['All agents', 'read (4)'])
    // The team's names only choose the pictures: they are never written on the card.
    expect(JSON.stringify({ ...hidden, team: [] })).not.toMatch(/secret|acme/)
    expect(agentCardData(week, week.agents[0], false).agentName).toBe('Custom agent')
    expect(agentCardData(week, week.agents[0], true).agentName).toBe('secret-client-')
    expect(cardData(week, true).tool).toBe('acme_get_issue (9)')
  })

  it('the first card is everyone together: the sum of all agents, drawn as a group', () => {
    const all = cardData(week, false)
    expect(all).toMatchObject({ title: 'My team week', agent: null, xp: 45, team: ['secret-client-bot', 'plan'], teamSize: 2 })
    expect(Object.fromEntries(all.rows)).toMatchObject({ Tools: '10', Turns: '3' })
  })

  it('writes only with letters the pixel font has, and shortens a long list', () => {
    const data = cardData(week, true)
    expect(data.achievements).toEqual(['First steps', 'Delegator', 'Finisher', '+2 more'])
    const text = [data.range, data.agentName, data.tool, ...data.rows.flat(), ...data.achievements].join('')
    expect([...text].filter((c) => !hasGlyph(c))).toEqual([])
    expect(cardData({ ...week, agents: [], favourites: [], achievements: [] }, false)).toMatchObject({ agentName: 'Nobody yet', tool: '-' })
  })

  it('makes a card per agent with its own counts, names hidden unless asked', () => {
    const own = agentCardData(week, week.agents[0], false)
    expect(own).toMatchObject({ title: 'Agent week', agentName: 'Custom agent', xp: 40, achievements: [] })
    expect(own.tool).toBeUndefined()
    expect(Object.fromEntries(own.rows)).toEqual({ Tools: '8', Turns: '3', Skills: '0', Subagents: '0', 'Active days': '2/7' })
    expect(agentCardData(week, week.agents[1], false).agentName).toBe('plan')
  })

  it('shines more the more the agent worked, and shows each agent\'s part of the week', () => {
    expect([0, 100, 500, 2000].map((xp) => rarityOf(xp).name)).toEqual(['Common', 'Rare', 'Epic', 'Legendary'])
    expect(agentCardData(week, week.agents[0], false).share).toBeCloseTo(11 / 13)
    expect(agentCardData({ ...week, tools: 0, turns: 0 }, { agent: 'plan', xp: 0 }, false).share).toBe(0)
    expect(cardData(week, false).share).toBeUndefined()
  })

  it('describes each card in words and offers its download', () => {
    HTMLCanvasElement.prototype.getContext = () => null
    render(<WeekCard week={week} looks={{}} demo={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Weekly summary' }))
    const cards = screen.getAllByRole('img').map((c) => c.getAttribute('aria-label'))
    expect(cards).toHaveLength(3)
    expect(cards[0]).toContain('All agents together: 2 agents, 45 XP')
    expect(cards[1]).toContain('Agent: Custom agent, 40 XP. Tools: 8')
    expect(cards[2]).toContain('Agent: plan, 5 XP')
    expect(screen.getByRole('button', { name: 'Download PNG of all agents' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /^Download PNG of/ })).toHaveLength(3)
  })
})
