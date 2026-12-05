/** The weekly summary card: drawn here in the pixel style, 240x160, and saved as a picture. Made to be shared, so it
 *  never has accounts, providers or models, and names of your own agents and tools only if you ask for them. */
import { drawText, textWidth } from './art/font'
import { defaultLook, frameCanvas, type Look } from './art/sprites'
import { DETAIL } from './types'

export type Week = {
  from: string; to: string; tools: number; skills: number; subagents: number; turns: number; active_days: number
  agents: AgentWeek[]; favourites: { tool: string; count: number }[]; achievements: string[]
}

/** One agent's week. The counts are missing in data saved by older versions. */
export type AgentWeek = { agent: string; xp: number; tools?: number; skills?: number; subagents?: number; turns?: number; active_days?: number }

const BUILT_IN_AGENTS = new Set(['build', 'plan', 'general', 'explore'])
const BUILT_IN_TOOLS = new Set(['read', 'write', 'edit', 'bash', 'grep', 'glob', 'list', 'patch', 'task', 'skill', 'webfetch', 'websearch', 'todowrite', 'todoread',
  // OpenCode 2
  'shell', 'subagent', 'question', 'execute'])

export type CardData = { title: string; range: string; agent: string | null; agentName: string; xp: number; rows: [string, string][]; tool?: string; achievements: string[] }

const nameOf = (agent: string, custom: boolean) => (custom || BUILT_IN_AGENTS.has(agent) ? agent.slice(0, 14) : 'Custom agent')

/** The card of the whole week, with its most active agent. */
export function cardData(week: Week, custom: boolean): CardData {
  const top = week.agents[0]
  const tool = week.favourites.find((f) => custom || BUILT_IN_TOOLS.has(f.tool))
  const shown = week.achievements.slice(0, 3)
  const more = week.achievements.length - shown.length
  return {
    title: 'My agent week',
    range: `${week.from} - ${week.to}`,
    agent: top?.agent ?? null,
    agentName: !top ? 'Nobody yet' : nameOf(top.agent, custom),
    xp: top?.xp ?? 0,
    rows: [['Tools', String(week.tools)], ['Turns', String(week.turns)], ['Skills', String(week.skills)], ['Subagents', String(week.subagents)], ['Active days', `${week.active_days}/7`]],
    tool: tool ? `${tool.tool.slice(0, 18)} (${tool.count})` : '-',
    achievements: more > 0 ? [...shown, `+${more} more`] : shown,
  }
}

/** The card of one agent's week. Achievements and tools are counted for everyone, so they are not on it. */
export function agentCardData(week: Week, a: AgentWeek, custom: boolean): CardData {
  const n = (v?: number) => String(v ?? 0)
  return {
    title: 'Agent week',
    range: `${week.from} - ${week.to}`,
    agent: a.agent,
    agentName: nameOf(a.agent, custom),
    xp: a.xp,
    rows: [['Tools', n(a.tools)], ['Turns', n(a.turns)], ['Skills', n(a.skills)], ['Subagents', n(a.subagents)], ['Active days', `${a.active_days ?? 0}/7`]],
    achievements: [],
  }
}

/** The card in words, for screen readers. */
export const cardText = (d: CardData) => `${d.title}, ${d.range}. ${d.tool === undefined ? 'Agent' : 'Most active'}: ${d.agentName}, ${d.xp} XP. `
  + `${d.rows.map(([k, v]) => `${k}: ${v}`).join(', ')}.` + (d.tool ? ` Top tool: ${d.tool}.` : '')
  + (d.achievements.length ? ` New achievements: ${d.achievements.join(', ')}.` : '')

export const CARD_W = 240
export const CARD_H = 160
export const CARD_SCALE = 6

export function drawCard(ctx: CanvasRenderingContext2D, data: CardData, looks: Record<string, Look>) {
  const box = (x: number, y: number, w: number, h: number, fill: string) => { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h) }
  ctx.setTransform(DETAIL, 0, 0, DETAIL, 0, 0)
  ctx.imageSmoothingEnabled = false
  box(0, 0, CARD_W, CARD_H, '#171230')
  box(3, 3, CARD_W - 6, CARD_H - 6, '#241d47')
  box(3, 3, CARD_W - 6, 22, '#3a2f73')
  drawText(ctx, data.title, 10, 7, '#ffd23f')
  drawText(ctx, data.range, 10, 16, '#c9c3ee')

  box(10, 31, 62, 70, '#bfa072')
  // The sheet may be unavailable (no canvas): the card is still readable.
  const sprite = data.agent ? frameCanvas('stand-down', looks[data.agent] ?? defaultLook(data.agent)) : null
  if (sprite) ctx.drawImage(sprite as CanvasImageSource, 17, 29, 48, 72)
  const centred = (text: string, y: number, color: string) => drawText(ctx, text, 41 - Math.floor(Math.min(textWidth(text), 84) / 2), y, color)
  centred(data.agentName, 105, '#ffffff')
  centred(`${data.xp} XP`, 114, '#ffd23f')

  data.rows.forEach(([label, value], i) => {
    const y = 33 + i * 14
    drawText(ctx, label, 100, y, '#c9c3ee')
    drawText(ctx, value, CARD_W - 12 - textWidth(value), y, '#ffffff')
    box(100, y + 10, CARD_W - 112, 1, '#3a2f73')
  })
  if (data.tool !== undefined) {
    drawText(ctx, 'Top tool', 100, 104, '#c9c3ee')
    drawText(ctx, data.tool, 100, 113, '#ffffff')
    drawText(ctx, data.achievements.length ? 'New achievements' : 'No new achievements', 10, 123, '#5fd0c4')
  }
  data.achievements.forEach((title, i) => drawText(ctx, title.slice(0, 18), 10 + (i % 2) * 114, 132 + Math.floor(i / 2) * 9, '#ffffff'))
  drawText(ctx, 'OpenCode Accounts Manager', CARD_W - 10 - textWidth('OpenCode Accounts Manager'), 150, '#8d85c4')
}
