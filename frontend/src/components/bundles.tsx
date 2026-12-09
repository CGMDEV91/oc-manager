/** Own bundles on the Installed page: groups of agents and skills, loaded everywhere or only in chosen projects. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  addProject, browse, deleteBundle, loadBundles, previewProject, removeProject, saveBundle, setInstalled,
  type Bundle, type BundleInput, type BundleItem, type BundleList, type FolderListing, type ProjectPlan,
} from '../services/bundles'
import { TARGETS, summary, type Installed, type Target } from '../services/store'
import { Icon } from './icons'
import { Modal } from './modal'
import { Tag, TargetBoxes } from './store'
import { Card, Empty, ErrorBox } from './ui'
import { ask } from './confirm'

const STATUS = { ok: 'Up to date', missing: 'Folder not found', conflict: 'Needs attention' } as const
const appNames = (targets: Target[]) => TARGETS.filter((t) => targets.includes(t.value)).map((t) => t.label).join(' and ')

/** Names as chips in a box of fixed height: what does not fit is counted in "+N more", so the card never grows. */
export function ChipList({ label, names }: { label: string; names: string[] }) {
  const box = useRef<HTMLUListElement>(null)
  const [shown, setShown] = useState(names.length)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const limit = el.clientHeight
      const chips = [...el.children] as HTMLElement[]
      // offsetTop is measured from the card, not the list: count from the first chip.
      const top = chips[0]?.offsetTop ?? 0
      const fit = limit ? chips.filter((c) => c.offsetTop - top + c.offsetHeight <= limit).length : chips.length
      setShown(fit)
    }
    measure()
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    watch?.observe(el)
    return () => watch?.disconnect()
  }, [names])
  const hidden = names.length - shown
  return (
    <div className="bundle-col">
      <h4 className="bundle-col-title">{label} <span className="muted">{names.length}</span></h4>
      {names.length ? (
        <ul ref={box} className="bundle-chips" aria-label={label}>
          {names.map((n, i) => <li key={n} className="bundle-chip" aria-hidden={i >= shown ? true : undefined}>{n}</li>)}
        </ul>
      ) : <p className="muted text-xs">None</p>}
      <p className="bundle-more muted text-xs" aria-live="polite">{hidden > 0 ? `+${hidden} more` : ''}</p>
    </div>
  )
}

function BundleCard({ bundle, busy, onInstall, onEdit, onDelete, onDetails }: {
  bundle: Bundle; busy: boolean; onInstall: () => void; onEdit: () => void; onDelete: () => void; onDetails: () => void
}) {
  const problems = bundle.projects.filter((p) => p.status !== 'ok').length
  return (
    <li className="bundle-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-semibold" title={bundle.name}>{bundle.name}</h3>
          <p className="muted bundle-desc text-xs">{bundle.description || 'No description.'}</p>
        </div>
        <span className="flex flex-wrap gap-1.5">
          <Tag dot={bundle.installed ? 'var(--ok, #3fa45b)' : '#8d8a99'}>{bundle.installed ? 'Installed' : 'Not installed'}</Tag>
          <Tag>{bundle.scope === 'global' ? 'Global' : `${bundle.projects.length} project${bundle.projects.length === 1 ? '' : 's'}`}</Tag>
          {problems > 0 && <Tag dot="var(--warn, #d9a11e)">{problems} to check</Tag>}
        </span>
      </div>
      <p className="muted text-xs">{appNames(bundle.targets)}</p>
      <div className="bundle-cols">
        <ChipList label="Agents" names={bundle.agents.map((a) => (a.enabled ? a.key : `${a.key} (off)`))} />
        <ChipList label="Skills" names={bundle.skills.map((s) => (s.enabled ? s.key : `${s.key} (off)`))} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={`btn btn-sm ${bundle.installed ? '' : 'btn-primary'}`} disabled={busy} onClick={onInstall}>
          <Icon name={bundle.installed ? 'power' : 'download'} size={14} />{bundle.installed ? 'Uninstall' : 'Install'}
        </button>
        <button className="btn btn-sm" onClick={onDetails}><Icon name="info" size={14} />View details</button>
        <button className="btn btn-sm" onClick={onEdit}><Icon name="edit" size={14} />Edit</button>
        <button className="btn btn-danger btn-sm" disabled={busy} onClick={onDelete}><Icon name="trash" size={14} />Delete</button>
      </div>
    </li>
  )
}

function Details({ bundle, onClose }: { bundle: Bundle; onClose: () => void }) {
  const row = (i: BundleItem) => (
    <li key={i.id} className="py-2">
      <div className="flex flex-wrap items-center gap-2"><span className="mono font-semibold">{i.key}</span><Tag>{i.kind === 'agent' ? 'Agent' : 'Skill'}</Tag>
        {i.general && <Tag>Also global</Tag>}{!i.enabled && <Tag>Disabled</Tag>}</div>
      {i.description && <p className="muted text-xs">{summary(i.description)}</p>}
    </li>
  )
  return (
    <Modal label="Bundle details" title={bundle.name} subtitle={bundle.description || 'Own bundle'} onClose={onClose}>
      <p className="text-sm">For {appNames(bundle.targets)}. {bundle.scope === 'global' ? 'Loaded in every project.' : 'Loaded only in the projects below.'} {bundle.installed ? 'Installed.' : 'Not installed.'}</p>
      <h4 className="bundle-col-title mt-3">Agents ({bundle.agents.length})</h4>
      {bundle.agents.length ? <ul className="divide-y divide-[var(--border)]">{bundle.agents.map(row)}</ul> : <p className="muted text-xs">None</p>}
      <h4 className="bundle-col-title mt-3">Skills ({bundle.skills.length})</h4>
      {bundle.skills.length ? <ul className="divide-y divide-[var(--border)]">{bundle.skills.map(row)}</ul> : <p className="muted text-xs">None</p>}
      {bundle.scope === 'projects' && <>
        <h4 className="bundle-col-title mt-3">Projects ({bundle.projects.length})</h4>
        <ul className="divide-y divide-[var(--border)]">
          {bundle.projects.map((p) => (
            <li key={p.id} className="py-2">
              <div className="flex flex-wrap items-center gap-2"><span className="mono break-all text-sm">{p.full}</span><Tag>{STATUS[p.status]}</Tag></div>
              {p.windows && <p className="muted mono text-xs">Windows: {p.windows}</p>}
              {p.problems.map((m) => <p key={m} className="text-xs" style={{ color: 'var(--warn, #d9a11e)' }}>{m}</p>)}
              {p.files.length > 0 && <details className="text-xs"><summary className="muted cursor-pointer">{p.files.length} files written</summary>
                <ul className="mono">{p.files.map((f) => <li key={f}>{f}</li>)}</ul></details>}
            </li>
          ))}
        </ul>
      </>}
    </Modal>
  )
}

/** Browses the projects folder, one level at a time. Only folders inside it are shown. */
export function FolderPicker({ onPick, onClose }: { onPick: (path: string) => void; onClose: () => void }) {
  const [here, setHere] = useState<FolderListing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const open = useCallback((path: string) => { browse(path).then((r) => { setHere(r); setError(null) }, (e) => setError((e as Error).message)) }, [])
  useEffect(() => { open('') }, [open])
  return (
    <Modal label="Choose a project" title="Choose a project" subtitle={here?.full ?? 'Projects folder'} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!here?.path} onClick={() => here && onPick(here.path)}>Use this folder</button>
      </>}>
      <ErrorBox error={error} />
      {here && <>
        <nav aria-label="Folder" className="folder-crumbs mono text-xs">
          <button className="link" onClick={() => open('')}>Projects folder</button>
          {here.path.split('/').filter(Boolean).map((part, i, all) => (
            <span key={i}> / <button className="link" onClick={() => open(all.slice(0, i + 1).join('/'))}>{part}</button></span>
          ))}
          {here.git && <Tag>git repo</Tag>}
        </nav>
        <ul className="folder-list" aria-label="Subfolders">
          {here.parent !== null && <li><button className="folder-row" onClick={() => open(here.parent ?? '')}><Icon name="back" size={14} />Up</button></li>}
          {here.dirs.map((d) => (
            <li key={d.path}><button className="folder-row" onClick={() => open(d.path)}>📁 {d.name}{d.git && <Tag>git</Tag>}</button></li>
          ))}
          {!here.dirs.length && <li className="muted text-xs">No folders here.</li>}
        </ul>
      </>}
    </Modal>
  )
}

function Projects({ bundle, folder, onChanged }: { bundle: Bundle; folder: string | null; onChanged: (r: BundleList) => void }) {
  const [path, setPath] = useState('')
  const [plan, setPlan] = useState<ProjectPlan | null>(null)
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const check = (p: string) => { setPath(p); setError(null); previewProject(bundle.id, p).then(setPlan, (e) => { setPlan(null); setError((e as Error).message) }) }
  const add = async () => {
    try { onChanged(await addProject(bundle.id, plan!.path)); setPlan(null); setPath('') } catch (e) { setError((e as Error).message) }
  }
  const remove = async (id: number) => {
    if (!(await ask({ title: 'Take this bundle out of the project?', message: 'The files it wrote there are deleted.', confirm: 'Take it out', danger: true }))) return
    try { onChanged(await removeProject(bundle.id, id)) } catch (e) { setError((e as Error).message) }
  }
  if (!folder) return <p className="muted text-sm">No projects folder is set up, so bundles can only be global. Run <code>och setup</code> and choose the folder that holds your projects.</p>
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-[var(--border)]">
        {bundle.projects.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span className="min-w-0"><span className="mono break-all text-sm">{p.full}</span> <Tag>{STATUS[p.status]}</Tag></span>
            <button className="btn btn-sm" onClick={() => void remove(p.id)}><Icon name="trash" size={13} />Remove</button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <input className="input min-w-0 flex-1" aria-label="Project path" placeholder={`${folder}/my-project`} value={path}
          onChange={(e) => { setPath(e.target.value); setPlan(null) }} />
        <button className="btn" disabled={!path.trim()} onClick={() => check(path)}>Check</button>
        <button className="btn" onClick={() => setPicking(true)}>📁 Browse</button>
      </div>
      <ErrorBox error={error} />
      {plan && (
        <div className="bundle-plan">
          <p className="text-sm"><b className="mono break-all">{plan.full}</b>{plan.windows && <span className="muted mono text-xs"> (Windows: {plan.windows})</span>}</p>
          <p className="muted text-xs">{bundle.installed ? 'These files are written now' : 'These files are written when you install the bundle'}{plan.git ? ' and hidden from git in .git/info/exclude' : ''}. Nothing else in the project is touched.</p>
          <ul className="mono text-xs">{plan.files.map((f) => <li key={f}>+ {f}</li>)}</ul>
          {plan.conflicts.length > 0 && <>
            <p className="text-xs" style={{ color: 'var(--warn, #d9a11e)' }}>Already there and not from OpenCode Harbor, so they are left as they are:</p>
            <ul className="mono text-xs">{plan.conflicts.map((f) => <li key={f}>! {f}</li>)}</ul>
          </>}
          <button className="btn btn-primary btn-sm mt-2" onClick={() => void add()}>Add project</button>
        </div>
      )}
      {picking && <FolderPicker onClose={() => setPicking(false)} onPick={(p) => { setPicking(false); check(p) }} />}
    </div>
  )
}

function Editor({ bundle, installed, folder, onClose, onSaved }: {
  bundle: Bundle | null; installed: Installed[]; folder: string | null; onClose: () => void; onSaved: (r: BundleList, id?: number) => void
}) {
  const [form, setForm] = useState<BundleInput>(() => ({
    name: bundle?.name ?? '', description: bundle?.description ?? '', scope: bundle?.scope ?? 'global',
    targets: bundle?.targets ?? ['opencode'], items: [...(bundle?.agents ?? []), ...(bundle?.skills ?? [])].map((i) => i.id),
  }))
  const [error, setError] = useState<string | null>(null)
  const choices = installed.filter((i) => i.kind !== 'mcp')
  const toggle = (id: number, on: boolean) => setForm({ ...form, items: on ? [...form.items, id] : form.items.filter((i) => i !== id) })
  const save = async () => {
    try {
      const r = await saveBundle(form, bundle?.id)
      onSaved(r, bundle?.id ?? r.bundles.find((b) => b.name === form.name.trim())?.id)
    } catch (e) { setError((e as Error).message) }
  }
  return (
    <Modal label="Bundle" title={bundle ? `Edit ${bundle.name}` : 'New bundle'} subtitle="A group of agents and skills" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn btn-primary" disabled={!form.name.trim()} onClick={() => void save()}>Save</button></>}>
      <ErrorBox error={error} />
      <label className="block text-sm font-semibold">Name<input className="input mt-1" value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <label className="mt-2 block text-sm font-semibold">Description<input className="input mt-1" value={form.description} maxLength={500} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><span className="font-semibold">For</span><TargetBoxes name="this bundle" value={form.targets} onChange={(targets) => setForm({ ...form, targets })} /></div>
      <fieldset className="mt-3">
        <legend className="text-sm font-semibold">Where</legend>
        <label className="flex items-center gap-2 text-sm"><input type="radio" name="scope" checked={form.scope === 'global'} onChange={() => setForm({ ...form, scope: 'global' })} /> Global: every project</label>
        <label className="flex items-center gap-2 text-sm"><input type="radio" name="scope" checked={form.scope === 'projects'} onChange={() => setForm({ ...form, scope: 'projects' })} /> Only in the projects I choose</label>
      </fieldset>
      <fieldset className="mt-3">
        <legend className="text-sm font-semibold">Agents and skills</legend>
        {!choices.length && <p className="muted text-xs">Install agents or skills from the Store first.</p>}
        <ul className="bundle-pick">
          {choices.map((i) => (
            <li key={i.id}><label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.items.includes(i.id)} onChange={(e) => toggle(i.id, e.target.checked)} />
              <span className="mono">{i.key}</span><Tag>{i.kind === 'agent' ? 'Agent' : 'Skill'}</Tag>
            </label></li>
          ))}
        </ul>
      </fieldset>
      {form.scope === 'projects' && (
        <section className="mt-3">
          <h4 className="text-sm font-semibold">Projects</h4>
          {bundle ? <Projects bundle={bundle} folder={folder} onChanged={(r) => onSaved(r, bundle.id)} />
            : <p className="muted text-xs">Save the bundle first, then add its projects here.</p>}
        </section>
      )}
    </Modal>
  )
}

/** The "Own bundles" section of the Installed page. */
export function OwnBundles({ installed, onChanged }: { installed: Installed[]; onChanged: () => void }) {
  const [data, setData] = useState<BundleList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Bundle | 'new' | null>(null)
  const [details, setDetails] = useState<Bundle | null>(null)
  useEffect(() => { loadBundles().then((r) => { if (Array.isArray(r?.bundles)) setData(r) }, (e) => setError((e as Error).message)) }, [installed])
  const take = (r: BundleList) => { if (Array.isArray(r?.bundles)) setData(r); setError(r.sync_error ? `Saved, but a file could not be written: ${r.sync_error}` : null); onChanged() }
  const act = async (fn: () => Promise<BundleList>) => {
    setBusy(true)
    try { take(await fn()) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const remove = async (b: Bundle) => {
    if (!(await ask({ title: `Delete the bundle ${b.name}?`, message: 'Its files are taken out of every project. Its agents and skills are kept: the ones not loaded now stay disabled.', confirm: 'Delete', danger: true }))) return
    const only = [...b.agents, ...b.skills].filter((i) => !i.general).length
    const also = only > 0 && await ask({ title: `Also remove ${only} agents and skills?`, message: 'They are only used through bundles and in no other bundle.', confirm: 'Remove them', cancel: 'Keep them', danger: true })
    void act(() => deleteBundle(b.id, also))
  }
  const current = editing === 'new' ? null : editing ? data?.bundles.find((b) => b.id === editing.id) ?? editing : null
  return (
    <Card title="Own bundles" subtitle="Your groups of agents and skills, for every project or only for the ones you choose. MCP servers are always global."
      action={<button className="btn btn-primary btn-sm" onClick={() => setEditing('new')}><Icon name="plus" size={14} />New bundle</button>}>
      <ErrorBox error={error} />
      {data && !data.bundles.length && <Empty icon="download">No bundles yet. Group the agents and skills you use together, and choose where they load.</Empty>}
      <ul className="bundle-grid">
        {data?.bundles.map((b) => (
          <BundleCard key={b.id} bundle={b} busy={busy} onInstall={() => void act(() => setInstalled(b.id, !b.installed))}
            onEdit={() => setEditing(b)} onDelete={() => remove(b)} onDetails={() => setDetails(b)} />
        ))}
      </ul>
      {editing && <Editor key={current?.id ?? 'new'} bundle={current} installed={installed} folder={data?.projects_folder ?? null}
        onClose={() => setEditing(null)} onSaved={(r, id) => { take(r); const b = r.bundles.find((x) => x.id === id); if (b) setEditing(b) }} />}
      {details && <Details bundle={details} onClose={() => setDetails(null)} />}
    </Card>
  )
}
