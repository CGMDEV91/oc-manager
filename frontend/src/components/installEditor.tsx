import { useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { install, TRUST, type Field, type InstalledList, type Preview, type Target, type Values } from '../services/store'
import { Icon } from './icons'
import { Select } from './select'
import { RiskTag, Tag, TargetBoxes } from './store'
import { ErrorBox } from './ui'

const TYPING_MS = 350

function CopyLine({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(text); setDone(true) } catch { /* the line can be selected by hand */ } }
  return (
    <div className="flex items-center gap-2">
      <span className="muted w-24 shrink-0 text-xs">{label}</span>
      <code className="mono min-w-0 flex-1 break-all rounded border border-[var(--border)] px-2 py-1 text-xs">{text}</code>
      <button type="button" className="btn btn-sm" aria-label={`Copy the ${label} line`} onClick={() => void copy()}>{done ? 'Copied' : 'Copy'}</button>
    </div>
  )
}

function Input({ field, value, onChange }: { field: Field; value: string; onChange: (v: string) => void }) {
  const id = `field-${field.id}`
  const hint = [field.help, field.path ? 'A path on the computer where OpenCode or Claude Code run.' : '', field.repeated ? 'One per line.' : ''].filter(Boolean)
  return (
    <div>
      <label htmlFor={id} className="mb-1 flex flex-wrap items-center gap-2 text-sm font-medium">
        <span className="mono break-all">{field.label}</span>
        <Tag>{field.required ? 'Required' : 'Optional'}</Tag>
      </label>
      {field.choices.length ? (
        <Select label={field.label} value={value} onChange={onChange} options={[...(field.required ? [] : [{ value: '', label: 'Not set' }]), ...field.choices.map((c) => ({ value: c, label: c }))]} />
      ) : field.repeated ? (
        <textarea id={id} className="input mono" rows={3} value={value} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={id} className="input mono" value={value} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
      {hint.map((h) => <p key={h} className="muted mt-1 break-words text-xs">{h}</p>)}
    </div>
  )
}

/** Review before installing: what it is, what has to be filled, and in plain text what will be written. */
export function InstallEditor({ name, targets: start = ['opencode'], values: given = {}, onClose, onInstalled }: {
  name: string; targets?: Target[]; values?: Values; onClose: () => void; onInstalled: (result: InstalledList) => void
}) {
  const [values, setValues] = useState<Values>(given)
  const [targets, setTargets] = useState<Target[]>(start)
  const [data, setData] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const asked = useRef(0)
  const version = useRef('latest')   // what was first shown stays what gets installed

  useEffect(() => {
    const mine = ++asked.current
    setChecking(true)
    const t = setTimeout(async () => {
      try {
        const result = await api<Preview>('/store/mcp/preview', 'POST', { name, version: version.current, values })
        if (mine !== asked.current) return
        version.current = result.version
        setData(result); setError(null)
      } catch (e) {
        if (mine === asked.current) setError((e as Error).message)
      } finally {
        if (mine === asked.current) setChecking(false)
      }
    }, data ? TYPING_MS : 0)
    return () => clearTimeout(t)
  }, [name, values])   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      const result = await install({ name, version: version.current, targets, values })
      if (!result) return
      if (result.sync_error) setError(`Installed, but a config file could not be written: ${result.sync_error}`)
      setDone(true)
      onInstalled(result)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const typed = data?.fields.filter((f) => !f.secret) ?? []
  const secrets = data?.fields.filter((f) => f.secret) ?? []
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={`Review and install ${data?.title ?? name}`} className="modal card">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold">{data?.title ?? name}</h2>
            <p className="muted mono break-all text-xs">{name}{data ? `, version ${data.version}` : ''}</p>
          </div>
          <button type="button" className="btn btn-sm" aria-label="Close" onClick={onClose} autoFocus><Icon name="x" size={14} /></button>
        </div>
        {!data && !error && <p className="muted mt-3">Reading the registry…</p>}
        {data && (
          <div className="mt-3 space-y-4 text-sm">
            <div className="flex flex-wrap gap-1.5">
              <Tag>{TRUST[data.trust]}</Tag>
              <Tag>{data.runs === 'local' ? 'Local' : data.runs === 'remote' ? 'Remote' : 'Manual setup'}</Tag>
              <RiskTag risk={data.risk} />
            </div>
            <p className="break-words">{data.description}</p>
            <div className="muted space-y-1 text-xs">
              {data.url && <div>Connects to: <span className="mono break-all">{data.url}</span></div>}
              {data.command && <div>Runs: <code className="mono break-all">{data.command}</code></div>}
              {data.repository && <div>Source code: <a className="break-all underline" href={data.repository} target="_blank" rel="noreferrer noopener">{data.repository}</a></div>}
            </div>
            <section>
              <h3 className="font-semibold">Safety review</h3>
              <ul className="list-disc pl-5">{data.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              <p className="muted mt-1 text-xs">Only the published description is checked. The code and the tools it offers are not read.</p>
            </section>
            {typed.length > 0 && (
              <section className="space-y-3">
                <h3 className="font-semibold">Fill in</h3>
                {typed.map((f) => <Input key={f.id} field={f} value={values[f.id] ?? f.default} onChange={(v) => setValues((all) => ({ ...all, [f.id]: v }))} />)}
              </section>
            )}
            {secrets.length > 0 && (
              <section className="space-y-2">
                <h3 className="font-semibold">Keys you set yourself</h3>
                <p className="muted text-xs">Keys are never written or stored here. Set them in the terminal before starting OpenCode or Claude Code, replacing your-key.</p>
                {secrets.map((f) => (
                  <div key={f.id} className="space-y-1 rounded-xl border border-[var(--border)] p-2">
                    <div className="flex flex-wrap items-center gap-2"><span className="mono break-all font-medium">{f.env}</span><Tag>{f.required ? 'Required' : 'Optional'}</Tag></div>
                    {f.help && <p className="muted break-words text-xs">{f.help}</p>}
                    {f.placeholder && <p className="muted break-words text-xs">Looks like: {f.placeholder}</p>}
                    <CopyLine label="Linux, macOS" text={`export ${f.env}="your-key"`} />
                    <CopyLine label="PowerShell" text={`$env:${f.env}="your-key"`} />
                  </div>
                ))}
              </section>
            )}
            {data.opencode ? (
              <section className="space-y-2">
                <h3 className="font-semibold">What will be written</h3>
                {targets.includes('opencode') && <label className="block text-xs">OpenCode, in this app's own config<textarea readOnly className="input mono mt-1 text-xs" rows={Math.min(10, data.opencode.split('\n').length)} value={data.opencode} /></label>}
                {targets.includes('claude-code') && <label className="block text-xs">Claude Code, used by oc-manager claude<textarea readOnly className="input mono mt-1 text-xs" rows={Math.min(10, data.claude!.split('\n').length)} value={data.claude!} /></label>}
              </section>
            ) : <p className="muted">This one needs manual setup. Follow the publisher's instructions.</p>}
            <details>
              <summary className="cursor-pointer font-semibold">Everything the publisher sent, as plain text</summary>
              <textarea readOnly aria-label="Published information" className="input mono mt-2 text-xs" rows={12} value={data.published} />
            </details>
            {data.problems.length > 0 && <ul role="status" className="list-disc pl-5" style={{ color: 'var(--danger, #e5484d)' }}>{data.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          </div>
        )}
        <ErrorBox error={error} />
        {done && <p role="status" className="mt-3">Installed. Restart OpenCode, or start Claude Code with oc-manager claude.</p>}
        {data?.installable && (
          <div className="modal-foot">
            <span className="muted text-xs">Install in</span>
            <TargetBoxes name={data.title} value={targets} onChange={setTargets} />
            <button type="button" className="btn btn-primary ml-auto" disabled={busy || checking || data.problems.length > 0} onClick={() => void submit()}>
              <Icon name="download" size={14} />{data.installed ? (data.installed === data.version ? 'Save again' : 'Update') : 'Install'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
