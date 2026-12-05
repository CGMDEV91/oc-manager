/** Collapsed "Weekly summary" panel: a card for the whole week and one per agent, each saved as a picture. */
import { useAccordion } from '../components/accordion'
import { useEffect, useRef, useState } from 'react'
import type { Look } from './art/sprites'
import { agentCardData, CARD_H, CARD_SCALE, CARD_W, cardData, cardText, drawCard, type CardData, type Week } from './week'
import { DETAIL } from './types'

/** Agent cards shown at most; the most active first. */
const MAX_AGENT_CARDS = 8

function Card({ data, looks, file }: { data: CardData; looks: Record<string, Look>; file: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx) drawCard(ctx, data, looks)
  })
  const download = () => {
    const big = document.createElement('canvas')
    big.width = CARD_W * CARD_SCALE
    big.height = CARD_H * CARD_SCALE
    const ctx = big.getContext('2d')
    if (!ctx || !canvas.current) return
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(canvas.current, 0, 0, big.width, big.height)
    big.toBlob((blob) => {
      if (!blob) return
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = file
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    }, 'image/png')
  }
  return (
    <figure className="w-full max-w-[360px]">
      <canvas ref={canvas} width={CARD_W * DETAIL} height={CARD_H * DETAIL} role="img" aria-label={cardText(data)} className="block w-full rounded-xl" style={{ imageRendering: 'pixelated' }} />
      <figcaption className="mt-2 flex items-center justify-between gap-2">
        <span className="truncate text-sm font-semibold">{data.tool === undefined ? data.agentName : 'All agents'}</span>
        <button type="button" className="btn btn-sm" aria-label={`Download PNG of ${data.tool === undefined ? data.agentName : 'all agents'}`} onClick={download}>Download PNG</button>
      </figcaption>
    </figure>
  )
}

export default function WeekCard({ week, looks, demo }: { week: Week; looks: Record<string, Look>; demo: boolean }) {
  const [open, setOpen] = useAccordion()
  const [custom, setCustom] = useState(false)
  const agents = week.agents.slice(0, MAX_AGENT_CARDS)

  return (
    <section className="card">
      <h2>
        <button type="button" aria-expanded={open} aria-controls="office-week" className="card-title flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)}>
          <span aria-hidden className="inline-block transition-transform" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>▸</span>
          Weekly summary
        </button>
      </h2>
      {open && <div id="office-week" className="mt-3">
        <p className="muted mb-3 text-xs">
          {demo ? 'Demo: example data. ' : 'The last 7 days (UTC). '}The first card is everyone together, then one per agent, the most active first.
          The pictures are made in your browser and never have accounts, providers or models.
        </p>
        <label className="mb-3 flex items-center gap-1.5 text-sm"><input type="checkbox" checked={custom} onChange={(e) => setCustom(e.target.checked)} /> Include my own agent and tool names</label>
        <div className="grid justify-items-start gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr))]">
          <Card data={cardData(week, custom)} looks={looks} file={`agent-week-${week.to}.png`} />
          {agents.map((a, i) => <Card key={a.agent} data={agentCardData(week, a, custom)} looks={looks} file={`agent-week-${week.to}-${i + 1}.png`} />)}
        </div>
        {!agents.length && <p className="muted mt-3 text-xs">No agent has worked this week yet. Cards for each agent appear here once they use tools or finish turns.</p>}
      </div>}
    </section>
  )
}
