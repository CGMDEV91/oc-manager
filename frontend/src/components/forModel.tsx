import { useState } from 'react'
import { diff, filesFrom, promptFor } from '../services/forModel'
import type { TextFile } from '../services/store'
import { Section } from './accordion'
import { Icon } from './icons'

export function CopyForModel({ title, files }: { title: string; files: { path: string; content: string | null }[] }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const copy = async () => { try { await navigator.clipboard.writeText(promptFor(title, files)); setState('done') } catch { setState('failed') } }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn btn-sm" onClick={() => void copy()}><Icon name="edit" size={14} />{state === 'done' ? 'Copied' : 'Copy for a model'}</button>
      <span className="modal-hint">{state === 'failed' ? 'The browser did not allow copying.' : 'Paste it into Claude Code or OpenCode to have it explained or changed. Check it holds no keys of yours.'}</span>
    </div>
  )
}

/** Brings a model's edited copy back: shows what changes against the current text, then puts it in the editor. */
export function ImportCopy({ files, current, onApply }: { files: TextFile[]; current: (f: TextFile) => string; onApply: (edits: Record<string, string>) => void }) {
  const [answer, setAnswer] = useState('')
  const [applied, setApplied] = useState(false)
  const found = Object.entries(filesFrom(answer))
  const known = new Map(files.filter((f) => f.content !== null).map((f) => [f.path, f]))
  const changes = found.filter(([path, text]) => known.has(path) && text.replace(/\n+$/, '') !== current(known.get(path)!).replace(/\n+$/, ''))
  const unknown = found.filter(([path]) => !known.has(path)).map(([path]) => path)
  return (
    <Section title="Import an edited copy" note="from a model's answer">
      <textarea aria-label="The model's answer" className="input mono text-xs" rows={6} style={{ overflowY: 'auto' }} value={answer}
        placeholder="Paste the answer here, with its === FILE: ... === lines" onChange={(e) => { setAnswer(e.target.value); setApplied(false) }} />
      {answer && !found.length && <p className="modal-hint">No files found between the marker lines.</p>}
      {unknown.length > 0 && <p className="modal-hint">Ignored, not files of this item: {unknown.join(', ')}</p>}
      {found.length > 0 && !changes.length && !applied && <p className="modal-hint">Nothing differs from the current text.</p>}
      {!applied && changes.map(([path, text]) => {
        const lines = diff(current(known.get(path)!), text)
        return (
          <div key={path}>
            <div className="mono text-xs font-semibold">{path}</div>
            {lines ? <pre className="diff">{lines.map((l, i) => <div key={i} data-mark={l.mark}>{l.mark} {l.text}</div>)}</pre>
              : <p className="modal-hint">Too large to compare line by line.</p>}
          </div>
        )
      })}
      {!applied && changes.length > 0 && <button type="button" className="btn btn-sm self-start" onClick={() => { onApply(Object.fromEntries(changes)); setApplied(true) }}>Use these changes</button>}
      {applied && <p role="status" className="modal-hint">Put into the files above. Review them, then save with the button below.</p>}
    </Section>
  )
}
