import { useEffect, useState } from 'react'
import { api } from '../services/api'
import { loadBundles, type Bundle } from '../services/bundles'
import { confirmed, summary, TRUST, type InstalledList, type LibraryPreview, type Review, type Target, type TextFile } from '../services/store'
import { Section } from './accordion'
import { CopyForModel, ImportCopy } from './forModel'
import { Icon } from './icons'
import { Modal } from './modal'
import { Select } from './select'
import { RiskTag, Tag, TargetBoxes } from './store'
import { ErrorBox } from './ui'

/** What is reviewed: an item of a source (to install or update), or an installed one (to edit its text). */
export type LibraryRef = { id: string; kind: 'skill' | 'agent' } | { installed: number; title: string }

type Shown = Review & Partial<LibraryPreview> & { key?: string }

const forOpenCode = (note: string) => note.includes('OpenCode')

function FileBox({ file, value, onChange }: { file: TextFile; value: string; onChange: (v: string) => void }) {
  return (
    <Section tone="files" title={<span className="mono">{file.path}</span>} note={`${file.size} bytes${file.content === null ? ', binary' : ''}`}>
      {file.content === null ? <p className="modal-hint">A binary file: it cannot be shown or edited.</p> : (
        <textarea aria-label={file.path} className="input mono text-xs" spellCheck={false} rows={value.split('\n').length} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </Section>
  )
}

/** Review before installing: every file in plain text, editable, with what has to be filled in and the license. */
export function LibraryEditor({ item, targets: start = ['opencode'], onClose, onInstalled }: {
  item: LibraryRef; targets?: Target[]; onClose: () => void; onInstalled: (result: InstalledList) => void
}) {
  const [data, setData] = useState<Shown | null>(null)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [targets, setTargets] = useState<Target[]>(start)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [bundles, setBundles] = useState<Bundle[]>([])
  const [into, setInto] = useState<number | null>(null)   // a bundle, or null = general
  const own = 'installed' in item
  useEffect(() => { if (!own) loadBundles().then((r) => setBundles(Array.isArray(r?.bundles) ? r.bundles : []), () => setBundles([])) }, [own])
  const ident = own ? String(item.installed) : item.id

  useEffect(() => {
    let alive = true
    const asked = own ? api<Shown>(`/store/installed/${item.installed}/files`) : api<Shown>('/store/library/preview', 'POST', { id: item.id, kind: item.kind })
    asked.then((r) => { if (alive) setData(r) }, (e) => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [ident])   // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    setBusy(true); setError(null); setDone(false)
    try {
      const result = own
        ? await confirmed(`/store/installed/${item.installed}/files`, 'PUT', { edits })
        : await confirmed('/store/library/install', 'POST', { id: item.id, kind: item.kind, version: data!.version, edits, targets, ...(into !== null ? { bundle_id: into } : {}) })
      if (!result) return
      if (result.sync_error) setError(`Saved, but a config file could not be written: ${result.sync_error}`)
      setDone(true)
      onInstalled(result)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const title = data?.title ?? (own ? item.title : item.id.split('/').pop()!)
  const text = (f: TextFile) => edits[f.path] ?? f.content ?? ''
  const left = data?.placeholders.filter((p) => data.files.some((f) => text(f).includes(p))) ?? []
  return (
    <Modal label={`Review ${title}`} title={title} subtitle={own ? 'Installed copy' : item.id} onClose={onClose}
      footer={data && data.installable !== false && (
        <>
          {!own && into === null && <><span className="text-xs font-semibold">Install in</span><TargetBoxes name={title} value={targets} onChange={setTargets} /></>}
          {!own && bundles.length > 0 && <><span className="text-xs font-semibold">Into</span><span className="w-56">
            <Select label="Install into" value={into === null ? '' : String(into)} onChange={(v) => setInto(v ? Number(v) : null)}
              options={[{ value: '', label: 'General (every project)' }, ...bundles.map((b) => ({ value: String(b.id), label: `Bundle: ${b.name}` }))]} /></span></>}
          <button type="button" className="btn btn-primary ml-auto" disabled={busy || (own && Object.keys(edits).length === 0)} onClick={() => void submit()}>
            <Icon name="download" size={14} />{own ? 'Save changes' : data.installed ? (data.installed === data.version ? 'Save again' : 'Update') : 'Install'}
          </button>
          <ErrorBox error={error} />
          {done && <p role="status" className="w-full text-sm">Saved. Restart OpenCode, or start Claude Code with oc-manager claude.</p>}
        </>
      )}>
      {!data && !error && <p className="muted">Reading the files…</p>}
      {(!data || data.installable === false) && <ErrorBox error={error} />}
      {data && (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-1.5">
            {data.trust && <Tag>{TRUST[data.trust]}</Tag>}
            <RiskTag risk={data.risk} />
          </div>
          {data.description && <p className="break-words">{summary(data.description)}</p>}
          {data.repository && <p className="modal-facts">Source: <a className="break-all underline" href={data.repository} target="_blank" rel="noreferrer noopener">{data.repository}</a></p>}
          {!own && data.installed && <p className="modal-hint">It is already installed. Saving here replaces your copy, including any changes you made to it.</p>}
          {data.blocked && <p role="status" className="notice risk-high">{data.blocked}</p>}
          <div className={`notice risk-${data.risk}`}>
            <h3 className="font-semibold">Safety review</h3>
            <ul className="list-disc pl-5">{data.reasons.map((r) => <li key={r} className="break-words">{r}</li>)}</ul>
            <p className="modal-hint">A few known patterns are checked and nothing is run. Read the files: your agent will follow them.</p>
          </div>
          {(data.env.length > 0 || data.placeholders.length > 0 || data.notes.some((n) => !forOpenCode(n))) && (
            <div className="notice">
              <h3 className="font-semibold">Before you use it</h3>
              {data.env.length > 0 && <p className="break-words">It reads or mentions these variables. If it needs them, set them in your terminal: <span className="mono">{data.env.join(', ')}</span></p>}
              {data.placeholders.length > 0 && <p className="break-words">Replace these in the files: <span className="mono">{data.placeholders.join(', ')}</span>{left.length ? ` (${left.length} left)` : ' (all replaced)'}</p>}
              {data.notes.filter((n) => !forOpenCode(n)).map((n) => <p key={n} className="break-words">{n}</p>)}
            </div>
          )}
          {!own && targets.includes('opencode') && (
            <Section tone="opencode" title="OpenCode" note="how it is installed">
              <p>{item.kind === 'skill' ? "Copied to this app's own skills folder, which its OpenCode config points to." : "Added as a subagent in this app's own OpenCode config. Tools it does not ask for are denied."}</p>
              {data.notes.filter(forOpenCode).map((n) => <p key={n} className="break-words">{n}</p>)}
            </Section>
          )}
          {!own && targets.includes('claude-code') && (
            <Section tone="claude" title="Claude Code" note="how it is installed">
              <p>Copied to this app's own plugin folder. Available when you start it with <code>oc-manager claude</code>, as <code>oc-manager-store:name</code>.</p>
            </Section>
          )}
          <CopyForModel title={title} files={data.files.map((f) => ({ path: f.path, content: f.content === null ? null : text(f) }))} />
          <h3 className="pt-1 font-semibold">Files, you can edit them (same text for both apps)</h3>
          {data.files.map((f) => <FileBox key={f.path} file={f} value={text(f)} onChange={(v) => setEdits((all) => ({ ...all, [f.path]: v }))} />)}
          {data.installable !== false && <ImportCopy files={data.files} current={text} onApply={(more) => setEdits((all) => ({ ...all, ...more }))} />}
          {data.license !== undefined && (
            <Section title="License">
              {data.license ? <textarea readOnly aria-label="License text" className="input mono text-xs" rows={data.license.split('\n').length} value={data.license} /> : <p className="modal-hint">The source publishes no license file for it.</p>}
            </Section>
          )}
        </div>
      )}
    </Modal>
  )
}
