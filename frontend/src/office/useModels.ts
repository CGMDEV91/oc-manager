/** Account and quota of every model in use, asked once per model and refreshed while the page is open. */
import { useEffect, useState } from 'react'
import type { ModelInfo, Sessions } from './info'

export const REFRESH_MS = 5000
export const modelKey = (s: { provider?: string; model?: string }) => (s.provider && s.model ? `${s.provider}/${s.model}` : '')

export function useModels(sessions: Sessions, load: (provider: string, model: string) => Promise<ModelInfo>) {
  const [models, setModels] = useState<ReadonlyMap<string, ModelInfo>>(new Map())
  // Another source (Live or Demo) starts from nothing: what the other one said does not apply.
  const [source, setSource] = useState(() => load)
  if (source !== load) { setSource(() => load); setModels(new Map()) }
  const wanted = new Map([...sessions.values()].filter(modelKey).map((s) => [modelKey(s), [s.provider!, s.model!] as const]))
  // Quota moves with every request, so a session that starts or stops working asks again at once.
  const changes = [...sessions.values()].map((s) => `${modelKey(s)}|${s.busy}|${s.lastCode}|${s.tokens?.output}`).sort().join()

  useEffect(() => {
    let live = true
    const ask = () => {
      for (const [key, [provider, model]] of wanted)
        load(provider, model).then((info) => { if (live) setModels((old) => new Map(old).set(key, info)) }, () => undefined)
    }
    ask()
    const timer = setInterval(ask, REFRESH_MS)
    return () => { live = false; clearInterval(timer) }
  }, [changes, load])

  return models
}
