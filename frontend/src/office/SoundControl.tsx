/** Sounds switch and volume, in the toolbar of the room. */
import { play, unlockAudio, type SoundPrefs } from './sounds'

export default function SoundControl({ value, onChange }: { value: SoundPrefs; onChange: (p: SoundPrefs) => void }) {
  const test = (volume: number) => { unlockAudio(); setTimeout(() => play('done', volume), 50) }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label className="flex items-center gap-1.5" title="A sound when an agent needs your permission or an answer, or finishes. Keep this page open.">
        <input type="checkbox" checked={value.on} onChange={(e) => { if (e.target.checked) test(value.volume); onChange({ ...value, on: e.target.checked }) }} /> Sounds
      </label>
      {value.on && <input type="range" aria-label="Sound volume" className="w-24" min={0} max={100} step={5} value={Math.round(value.volume * 100)}
        style={{ accentColor: 'var(--accent)' }} onChange={(e) => onChange({ ...value, volume: Number(e.target.value) / 100 })}
        onPointerUp={() => test(value.volume)} />}
    </div>
  )
}
