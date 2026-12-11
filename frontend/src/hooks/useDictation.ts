/** Voice dictation for the chat's message box, with the browser's own Web Speech API: no dependency and nothing of this
 *  app's server involved. Browsers without it (Firefox) get no microphone button. */
import { useCallback, useEffect, useRef, useState } from 'react'

type Alternative = { transcript: string }
type Result = { isFinal: boolean; length: number; [index: number]: Alternative }
type Results = { length: number; [index: number]: Result }
export type Recognition = {
  continuous: boolean; interimResults: boolean; lang: string
  start(): void; stop(): void; abort(): void
  onresult: ((e: { results: Results }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

/** The browser's speech recognition, or null where there is none. */
export function speechRecognition(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** What the box holds while dictating: what was typed before, then the words heard. `kept` leaves out the words still
 *  being guessed (interim), which change until they are final. */
export function dictated(before: string, results: Results): { text: string; kept: string } {
  const finals: string[] = []
  const guesses: string[] = []
  for (let i = 0; i < results.length; i++) {
    const words = results[i]?.[0]?.transcript?.trim()
    if (words) (results[i].isFinal ? finals : guesses).push(words)
  }
  const join = (head: string, tail: string) => (!tail ? head : !head || /\s$/.test(head) ? head + tail : `${head} ${tail}`)
  const kept = join(before, finals.join(' '))
  return { kept, text: join(kept, guesses.join(' ')) }
}

const PROBLEM: Record<string, string> = {
  'not-allowed': 'Microphone blocked: allow it in the browser',
  'service-not-allowed': 'Microphone blocked: allow it in the browser',
  'no-speech': 'No speech heard: try again',
  'audio-capture': 'No microphone found',
  network: 'The browser could not reach its speech service',
}

/** Dictation into a text value. `stop` keeps what was heard; `cancel` (the message is being sent) writes nothing more. */
export function useDictation(value: string, onChange: (v: string) => void) {
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rec = useRef<Recognition | null>(null)
  const latest = useRef({ value, onChange })
  latest.current = { value, onChange }
  const supported = speechRecognition() !== null

  const cancel = useCallback(() => {
    const r = rec.current
    rec.current = null
    setListening(false)
    if (r) { try { r.abort() } catch { /* already ended */ } }
  }, [])
  const stop = useCallback(() => {
    if (rec.current) { try { rec.current.stop() } catch { cancel() } }
  }, [cancel])

  const start = useCallback(() => {
    const Api = speechRecognition()
    if (!Api || rec.current) return
    const r = new Api()
    r.continuous = true
    r.interimResults = true
    r.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US'
    const before = latest.current.value
    let kept = before
    let wrote: string = before   // anything typed or cleared from here on stops dictation
    r.onresult = (e) => {
      if (rec.current !== r) return
      if (latest.current.value !== wrote) { cancel(); return }   // the person typed: their text stays
      const d = dictated(before, e.results)
      kept = d.kept
      wrote = d.text
      latest.current.onChange(d.text)
      latest.current.value = d.text   // a second result before React renders sees this text
    }
    r.onerror = (e) => {
      if (rec.current !== r) return
      if (PROBLEM[e.error]) setError(PROBLEM[e.error])
    }
    r.onend = () => {
      if (rec.current !== r) return
      rec.current = null
      setListening(false)
      // Words still being guessed when it stopped are dropped, unless the person changed the text since.
      if (wrote !== null && latest.current.value === wrote && wrote !== kept) latest.current.onChange(kept)
    }
    rec.current = r
    setError(null)
    setListening(true)
    try { r.start() } catch { rec.current = null; setListening(false); setError('Dictation could not start') }
  }, [cancel])

  const toggle = useCallback(() => (rec.current ? stop() : start()), [start, stop])
  useEffect(() => () => { const r = rec.current; rec.current = null; try { r?.abort() } catch { /* ended */ } }, [])
  return { supported, listening, error, clearError: () => setError(null), start, stop, cancel, toggle }
}
