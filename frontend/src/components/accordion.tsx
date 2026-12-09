import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'

/** The app's rule for anything that unfolds: opening one folds the others of its group, so the page stays readable. */
const OPENED = 'och-accordion'
type Opened = { group: string; id: string }

export function useAccordion(group = 'page') {
  const id = useId()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const other = (e: Event) => {
      const { detail } = e as CustomEvent<Opened>
      if (detail.group === group && detail.id !== id) setOpen(false)
    }
    window.addEventListener(OPENED, other)
    return () => window.removeEventListener(OPENED, other)
  }, [group, id])
  const set = useCallback((next: boolean) => {
    if (next) window.dispatchEvent(new CustomEvent<Opened>(OPENED, { detail: { group, id } }))
    setOpen(next)
  }, [group, id])
  return [open, set] as const
}

export type Tone = 'opencode' | 'claude' | 'fill' | 'keys' | 'files' | 'plain'

/** A coloured, folded section of a review window. Its content stays in the page while folded, so nothing typed is lost. */
export function Section({ title, note, tone = 'plain', children }: { title: ReactNode; note?: ReactNode; tone?: Tone; children: ReactNode }) {
  const [open, setOpen] = useAccordion('window')
  const id = useId()
  const box = useRef<HTMLElement>(null)
  useEffect(() => { if (open) box.current?.scrollIntoView?.({ block: 'nearest' }) }, [open])   // folding another one moves things
  return (
    <section ref={box} className={`zone tone-${tone}`}>
      <button type="button" className="zone-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span aria-hidden="true" className="zone-arrow">▸</span>
        <span className="min-w-0 flex-1 break-words">{title}</span>
        {note && <span className="zone-note">{note}</span>}
      </button>
      <div id={id} className="zone-body" hidden={!open}>{children}</div>
    </section>
  )
}
