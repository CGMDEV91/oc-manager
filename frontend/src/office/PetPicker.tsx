/** "Office pet": choose the pet that lives in the office, see each one moving before choosing, and give it a name. Only
 *  the active pet gains experience from the agents' work; every kind keeps its own level, and a new one starts at 1. */
import { useEffect, useRef, useState } from 'react'
import { Modal } from '../components/modal'
import { PET_KINDS, type PetKind } from './petArt'
import { drawView, GROWTH, sceneTheme, setPetStyle, STAGE_H, STAGE_W } from './stage'
import { viewAt } from './stage/timeline'

export function PetPicker({ kind, name, shown, active, levels, scene, onSave, onRemove, onClose }: {
  kind: PetKind; name: string; shown: boolean; active: string | null; levels: Record<string, number>
  scene?: { id: string; palette: Parameters<typeof sceneTheme>[1] }
  onSave: (next: { kind: PetKind; name: string }) => void; onRemove: () => void; onClose: () => void
}) {
  const [pick, setPick] = useState<PetKind>(kind)
  const [title, setTitle] = useState(name)
  const canvas = useRef<HTMLCanvasElement>(null)

  // The chosen one moves on a small stage, in the office's own place.
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    setPetStyle({ kind: pick, grow: GROWTH.baby, alt: false, wear: { room: scene ? sceneTheme(scene.id, scene.palette) : undefined } })
    let frame = 0
    const start = performance.now()
    const tick = (now: number) => {
      const t = now - start, cycle = t % 9000
      // Idle, then a little cheer every few seconds, so it shows some life.
      drawView(ctx, viewAt({ kind: pick, status: 'happy', asleep: false, anim: cycle > 6000 ? 'cheer' : null, elapsed: cycle - 6000, t: now, reduced: false, hour: new Date().getHours() }))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [pick, scene])

  const levelOf = (k: string) => levels[k] ?? 1
  const isNew = (k: string) => !(k in levels)
  const label = PET_KINDS.find((k) => k.value === pick)?.label ?? 'Pet'
  const current = shown && active === pick

  return (
    <Modal label="Office pet" title="Office pet" subtitle="Grows with your agents' work" onClose={onClose} className="pet-picker">
      <p className="pet-picker-note">
        You can switch pets at any time, but <b>only the active pet in the office gains experience</b> and levels up while your
        agents work (finished turns, skills and recovered errors). Each pet keeps its own level; a new one starts at <b>level 1</b>.
        Every new level gives 10 stars for its shop.
      </p>
      <div className="pet-picker-stage">
        <canvas ref={canvas} width={STAGE_W} height={STAGE_H} role="img" aria-label={`${label}, level ${levelOf(pick)}`} />
        <span className="pet-picker-badge">LV {levelOf(pick)}{isNew(pick) ? ' · new' : ''}</span>
      </div>
      <div role="radiogroup" aria-label="Kind of pet" className="pet-picker-kinds">
        {PET_KINDS.map((k) => (
          <button key={k.value} type="button" role="radio" aria-checked={pick === k.value} className={`pet-slot ${pick === k.value ? 'pet-slot-on' : ''}`} onClick={() => setPick(k.value)}>
            <span className="pet-slot-name">{k.label}</span>
            <span className={`pet-slot-tag ${isNew(k.value) ? 'pet-slot-short' : 'pet-slot-mine'}`}>{isNew(k.value) ? 'Lv 1 · new' : `Lv ${levelOf(k.value)}`}</span>
            {shown && active === k.value && <span className="pet-slot-tag">In the office</span>}
          </button>
        ))}
      </div>
      <label className="pet-picker-name">
        <span>Name</span>
        <input className="input" maxLength={12} placeholder={label} value={title} onChange={(e) => setTitle(e.target.value.replace(/[^A-Za-z0-9 _-]/g, ''))} />
      </label>
      <div className="pet-picker-actions">
        <button type="button" className="btn btn-primary" onClick={() => onSave({ kind: pick, name: title })}>
          {current ? 'Save' : shown ? `Make the ${label.toLowerCase()} the office pet` : `Add the ${label.toLowerCase()} to the office`}
        </button>
        {shown && <button type="button" className="btn" onClick={onRemove}>Remove from the office</button>}
      </div>
    </Modal>
  )
}
