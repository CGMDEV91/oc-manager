/** Collapsed "Weekly summary" panel: preview of the card and a button that saves it as a picture. */
import { useEffect, useRef, useState } from 'react'
import type { Look } from './art/sprites'
import { CARD_H, CARD_SCALE, CARD_W, cardData, drawCard, type Week } from './week'

export default function WeekCard({ week, looks, demo }: { week: Week; looks: Record<string, Look>; demo: boolean }) {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const data = cardData(week, custom)

  useEffect(() => {
    const ctx = open ? canvas.current?.getContext('2d') : null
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
      link.download = `agent-week-${week.to}.png`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    }, 'image/png')
  }

  const text = `My agent week, ${data.range}. Most active: ${data.agentName}, ${data.xp} XP. ${data.rows.map(([k, v]) => `${k}: ${v}`).join(', ')}. Top tool: ${data.tool}.`
    + (data.achievements.length ? ` New achievements: ${data.achievements.join(', ')}.` : '')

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
          {demo ? 'Demo: example data. ' : 'The last 7 days (UTC). '}The picture is made in your browser and never has accounts, providers or models.
        </p>
        <canvas ref={canvas} width={CARD_W} height={CARD_H} role="img" aria-label={text} className="block w-full max-w-[720px] rounded-xl" style={{ imageRendering: 'pixelated' }} />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-sm btn-primary" onClick={download}>Download PNG</button>
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={custom} onChange={(e) => setCustom(e.target.checked)} /> Include my own agent and tool names</label>
        </div>
      </div>}
    </section>
  )
}
