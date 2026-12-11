/** Installing the dashboard as an app (PWA). Chrome and Edge fire `beforeinstallprompt` once, early, when the page can
 *  be installed: it is kept here from the first moment (imported by main.tsx) so the button can open the browser's
 *  own install dialog later. Safari (iPhone/iPad) has no such event: there the button shows the steps instead. */
import { useEffect, useState } from 'react'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: InstallPromptEvent | null = null
let installed = false
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()   // no mini-infobar: the button in the header offers it
    deferred = e as InstallPromptEvent
    changed()
  })
  window.addEventListener('appinstalled', () => { installed = true; deferred = null; changed() })
}

/** Already running as the installed app. */
export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
}

/** iPhone or iPad, including iPadOS that reports itself as a Mac. */
export function isIOS() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

const isTouch = () => window.matchMedia?.('(pointer: coarse)').matches ?? false

/** prompt: the browser can install it now. ios: Safari's Share steps. manual: a phone browser that gave no event yet
 *  (menu steps). null: nothing to offer (installed already, or a desktop browser that cannot install it). */
export type InstallMode = 'prompt' | 'ios' | 'manual' | null

export function installMode(): InstallMode {
  if (installed || isStandalone()) return null
  if (deferred) return 'prompt'
  if (isIOS()) return 'ios'
  return isTouch() ? 'manual' : null
}

/** Opens the browser's install dialog. True when the person accepted. */
export async function promptInstall() {
  const e = deferred
  if (!e) return false
  deferred = null   // the event can be used once
  await e.prompt()
  const { outcome } = await e.userChoice
  changed()
  return outcome === 'accepted'
}

export function useInstallMode(): InstallMode {
  const [mode, setMode] = useState(installMode)
  useEffect(() => {
    const update = () => setMode(installMode())
    listeners.add(update)
    update()
    return () => { listeners.delete(update) }
  }, [])
  return mode
}

/** Tests only. */
export function resetInstallForTests() { deferred = null; installed = false; changed() }
