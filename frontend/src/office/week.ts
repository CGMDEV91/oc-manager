/** The weekly summary card: a pixel-art trading card drawn here at 1600x1000, and saved as a picture. Made to be shared, so it
 *  never has accounts, providers or models, and names of your own agents and tools only if you ask for them. */
import { drawText, textWidth } from './art/font'
import { defaultLook, frameCanvas, type Look } from './art/sprites'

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

export type CardData = {
  title: string; range: string; agent: string | null; agentName: string; xp: number; rows: [string, string][]; tool?: string; achievements: string[]
  /** The agent's level, when known. */
  level?: number
  /** On an agent's card: its part of the week's tools and turns, 0 to 1. */
  share?: number
  /** On the card of everyone together: the most active agents drawn as a group, and how many worked. */
  team?: string[]
  teamSize?: number
}

const nameOf = (agent: string, custom: boolean) => (custom || BUILT_IN_AGENTS.has(agent) ? agent.slice(0, 14) : 'Custom agent')

/** The card of the whole week: every agent together, its numbers the sum of all of them. */
export function cardData(week: Week, custom: boolean): CardData {
  const tool = week.favourites.find((f) => custom || BUILT_IN_TOOLS.has(f.tool))
  const shown = week.achievements.slice(0, 3)
  const more = week.achievements.length - shown.length
  return {
    title: 'My team week',
    range: `${week.from} - ${week.to}`,
    agent: null,
    agentName: week.agents.length ? 'All agents' : 'Nobody yet',
    xp: week.agents.reduce((sum, a) => sum + a.xp, 0),
    team: week.agents.slice(0, 3).map((a) => a.agent),
    teamSize: week.agents.length,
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
    share: Math.min(1, ((a.tools ?? 0) + (a.turns ?? 0)) / Math.max(1, week.tools + week.turns)),
  }
}

/** The card in words, for screen readers. */
export const cardText = (d: CardData) => `${d.title}, ${d.range}. `
  + (d.team ? `All agents together: ${d.teamSize} ${d.teamSize === 1 ? 'agent' : 'agents'}, ${d.xp} XP. ` : `Agent: ${d.agentName}, ${d.xp} XP. `)
  + `${d.rows.map(([k, v]) => `${k}: ${v}`).join(', ')}.` + (d.tool ? ` Top tool: ${d.tool}.` : '')
  + (d.achievements.length ? ` New achievements: ${d.achievements.join(', ')}.` : '')

/** How rare the card looks, from the agent's XP: the more it worked, the shinier. */
export type Rarity = { name: string; main: string; glow: string; dark: string }
const RARITIES: [number, Rarity][] = [
  [2000, { name: 'Legendary', main: '#ffc94a', glow: '#ff9f1c', dark: '#3a2207' }],
  [500, { name: 'Epic', main: '#c084fc', glow: '#a855f7', dark: '#2a0f45' }],
  [100, { name: 'Rare', main: '#60a5fa', glow: '#3b82f6', dark: '#0c2147' }],
  [0, { name: 'Common', main: '#9ca3c7', glow: '#6b7299', dark: '#1b1e33' }],
]
export const rarityOf = (xp: number) => RARITIES.find(([min]) => xp >= min)![1]

export const CARD_W = 1600
export const CARD_H = 1000

type Ctx = CanvasRenderingContext2D

function rounded(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** Pixel-font text, `scale` real pixels per font pixel, with a hard drop shadow. Returns its width. */
function pixelText(ctx: Ctx, text: string, x: number, y: number, scale: number, color: string, shadow = 'rgba(0,0,0,.55)') {
  ctx.save()
  ctx.setTransform(scale, 0, 0, scale, Math.round(x), Math.round(y))
  if (shadow) drawText(ctx, text, 1, 1, shadow)
  drawText(ctx, text, 0, 0, color)
  ctx.restore()
  return textWidth(text) * scale
}

/** The largest scale, up to `max`, at which the text fits in `width`. */
const fit = (text: string, width: number, max: number) => Math.max(2, Math.min(max, Math.floor(width / Math.max(1, textWidth(text)))))

const STAT_COLOURS = ['#5fd0c4', '#ffd23f', '#f472b6', '#818cf8']

export function drawCard(ctx: Ctx, data: CardData, looks: Record<string, Look>) {
  const r = rarityOf(data.xp)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, CARD_W, CARD_H)
  ctx.imageSmoothingEnabled = false

  // Frame: a glowing border in the rarity's colour around a deep night background.
  ctx.save()
  ctx.shadowColor = r.glow
  ctx.shadowBlur = 40
  rounded(ctx, 24, 24, CARD_W - 48, CARD_H - 48, 48)
  ctx.fillStyle = r.main
  ctx.fill()
  ctx.restore()
  const bg = ctx.createLinearGradient(0, 0, CARD_W, CARD_H)
  bg.addColorStop(0, '#1d1640')
  bg.addColorStop(0.55, '#140f2e')
  bg.addColorStop(1, r.dark)
  rounded(ctx, 38, 38, CARD_W - 76, CARD_H - 76, 38)
  ctx.fillStyle = bg
  ctx.fill()
  ctx.save()
  ctx.clip()
  // Pixel stars, always in the same places.
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 90; i++) {
    const size = rnd() < 0.15 ? 8 : 4
    ctx.fillStyle = `rgba(255,255,255,${0.05 + rnd() * 0.18})`
    ctx.fillRect(Math.floor(rnd() * CARD_W / 4) * 4, Math.floor(rnd() * CARD_H / 4) * 4, size, size)
  }
  // A soft light from the top right.
  const shine = ctx.createRadialGradient(CARD_W, 0, 0, CARD_W, 0, 900)
  shine.addColorStop(0, 'rgba(255,255,255,.10)')
  shine.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = shine
  ctx.fillRect(0, 0, CARD_W, CARD_H)
  ctx.restore()

  // Header.
  pixelText(ctx, data.title, 80, 78, 8, '#ffd23f', '#5a3a00')
  pixelText(ctx, data.range, 82, 158, 4, '#c9c3ee')
  const badge = r.name.toUpperCase()
  const bw = textWidth(badge) * 5 + 56
  rounded(ctx, CARD_W - 80 - bw, 76, bw, 72, 36)
  ctx.fillStyle = r.main
  ctx.fill()
  pixelText(ctx, badge, CARD_W - 80 - bw + 28, 95, 5, r.dark, '')

  // Portrait: the agent on a lit stage.
  const px = 80, py = 220, pw = 460, ph = 530
  rounded(ctx, px, py, pw, ph, 32)
  const stage = ctx.createRadialGradient(px + pw / 2, py + ph * 0.45, 20, px + pw / 2, py + ph * 0.45, ph * 0.7)
  stage.addColorStop(0, r.glow)
  stage.addColorStop(0.45, r.dark)
  stage.addColorStop(1, '#0d0a1f')
  ctx.fillStyle = stage
  ctx.fill()
  ctx.save()
  ctx.clip()
  for (let x = 0; x < pw; x += 40) for (let y = 0; y < 120; y += 40) {
    ctx.fillStyle = ((x + y) / 40) % 2 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.18)'
    ctx.fillRect(px + x, py + ph - 120 + y, 40, 40)
  }
  ctx.restore()
  ctx.lineWidth = 6
  ctx.strokeStyle = r.main
  rounded(ctx, px, py, pw, ph, 32)
  ctx.stroke()
  ctx.fillStyle = 'rgba(0,0,0,.45)'
  ctx.beginPath()
  ctx.ellipse(px + pw / 2, py + ph - 92, 120, 22, 0, 0, Math.PI * 2)
  ctx.fill()
  // The sheet may be unavailable (no canvas): the card is still readable.
  const centre = px + pw / 2
  const draw = (agent: string, x: number, feet: number, w: number) => {
    const sprite = frameCanvas('stand-down', looks[agent] ?? defaultLook(agent))
    if (sprite) ctx.drawImage(sprite as CanvasImageSource, Math.round(x - w / 2), Math.round(feet - w * 1.5), w, w * 1.5)
  }
  // The sheet may be unavailable (no canvas): the card is still readable.
  if (data.team?.length) {
    // The group: the most active in front, the next two a step behind.
    const [first, second, third] = data.team
    if (third) draw(third, centre + 118, py + ph - 100, 192)
    if (second) draw(second, centre - 118, py + ph - 100, 192)
    draw(first, centre, py + ph - 76, second ? 256 : 288)
  } else if (data.agent) draw(data.agent, centre, py + ph - 80, 288)

  const nameScale = fit(data.agentName, pw, 7)
  pixelText(ctx, data.agentName, centre - (textWidth(data.agentName) * nameScale) / 2, 784, nameScale, '#ffffff')
  const xp = data.team ? `${data.teamSize} ${data.teamSize === 1 ? 'AGENT' : 'AGENTS'}  ${data.xp} XP` : `${data.level ? `LV ${data.level}  ` : ''}${data.xp} XP`
  pixelText(ctx, xp, centre - (textWidth(xp) * 5) / 2, 852, 5, '#ffd23f', '#5a3a00')

  // Stats: four big tiles.
  const sx = 600, sw = (CARD_W - 80 - sx - 30) / 2, sh = 170
  const counts = data.rows.filter(([k]) => k !== 'Active days')
  counts.slice(0, 4).forEach(([label, value], i) => {
    const x = sx + (i % 2) * (sw + 30), y = 220 + Math.floor(i / 2) * (sh + 28)
    rounded(ctx, x, y, sw, sh, 24)
    ctx.fillStyle = 'rgba(255,255,255,.06)'
    ctx.fill()
    ctx.fillStyle = STAT_COLOURS[i]
    ctx.fillRect(x, y + 28, 10, sh - 56)
    pixelText(ctx, label.toUpperCase(), x + 40, y + 30, 4, '#c9c3ee')
    pixelText(ctx, value, x + 40, y + 76, fit(value, sw - 70, 10), STAT_COLOURS[i])
  })

  // Active days as seven pips.
  const days = Number((data.rows.find(([k]) => k === 'Active days')?.[1] ?? '0/7').split('/')[0])
  const dy = 640
  pixelText(ctx, 'ACTIVE DAYS', sx, dy + 14, 4, '#c9c3ee')
  for (let d = 0; d < 7; d++) {
    const x = sx + 300 + d * 74
    rounded(ctx, x, dy, 56, 56, 12)
    ctx.fillStyle = d < days ? '#34d399' : 'rgba(255,255,255,.08)'
    ctx.fill()
    if (d < days) { ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.fillRect(x + 10, dy + 10, 14, 8) }
  }
  pixelText(ctx, `${days}/7`, CARD_W - 80 - textWidth(`${days}/7`) * 6, dy + 8, 6, '#ffffff')

  if (data.tool !== undefined) {
    pixelText(ctx, 'TOP TOOL', sx, 736, 4, '#c9c3ee')
    pixelText(ctx, data.tool.toUpperCase(), sx + 300, 730, fit(data.tool, CARD_W - 80 - sx - 300, 5), '#ffffff')
    // Achievements as gold badges, two per row.
    const list = data.achievements.length ? data.achievements : ['No new achievements']
    const aw = (CARD_W - 80 - sx - 24) / 2
    list.slice(0, 4).forEach((title, i) => {
      const x = sx + (i % 2) * (aw + 24), y = 800 + Math.floor(i / 2) * 72
      const none = !data.achievements.length
      rounded(ctx, x, y, aw, 58, 29)
      ctx.fillStyle = none ? 'rgba(255,255,255,.06)' : 'rgba(255,210,63,.14)'
      ctx.fill()
      if (!none) {
        ctx.fillStyle = '#ffd23f'
        ctx.fillRect(x + 22, y + 21, 16, 16)
        ctx.fillStyle = '#fff3c4'
        ctx.fillRect(x + 26, y + 25, 6, 6)
      }
      const t = title.slice(0, 20).toUpperCase()
      pixelText(ctx, t, x + (none ? 26 : 56), y + 15, Math.min(4, fit(t, aw - 80, 4)), none ? '#8d85c4' : '#fff3c4')
    })
  }

  if (data.share !== undefined) {
    // An agent's card: its part of everything done this week.
    const pct = Math.round(data.share * 100)
    pixelText(ctx, 'SHARE OF THE WEEK', sx, 760, 4, '#c9c3ee')
    pixelText(ctx, `${pct}%`, CARD_W - 80 - textWidth(`${pct}%`) * 6, 752, 6, '#ffffff')
    const bw2 = CARD_W - 80 - sx
    rounded(ctx, sx, 820, bw2, 44, 22)
    ctx.fillStyle = 'rgba(255,255,255,.08)'
    ctx.fill()
    if (pct > 0) {
      const bar = ctx.createLinearGradient(sx, 0, sx + bw2, 0)
      bar.addColorStop(0, r.glow)
      bar.addColorStop(1, r.main)
      rounded(ctx, sx, 820, Math.max(44, (bw2 * pct) / 100), 44, 22)
      ctx.fillStyle = bar
      ctx.fill()
    }
  }

  const brand = 'OPENCODE MANAGER'
  const bx = centre - (textWidth(brand) * 3 + 30) / 2
  ctx.fillStyle = r.main
  ctx.fillRect(bx, 921, 18, 18)
  pixelText(ctx, brand, bx + 30, 920, 3, '#8d85c4')
}
