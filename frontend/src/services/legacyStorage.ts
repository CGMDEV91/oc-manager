/** Preferences saved by older versions move to och-* once: fam-* (before 0.4.0) and ocm-* (before the rename to
 *  OpenCode Harbor). The theme, the sidebar, the open sections and the office view stay as the user left them.
 *  (The dashboard's new address, och.localhost, is another origin: a browser starts with empty storage there.) */
export const RENAMED = ['theme', 'sidebar', 'accordion', 'office-view', 'office-sound']
const OLD_PREFIXES = ['ocm-', 'fam-']

export function migrateStorage(store: Storage | undefined = globalThis.localStorage): void {
  try {
    for (const key of RENAMED) {
      for (const prefix of OLD_PREFIXES) {
        const old = store?.getItem(`${prefix}${key}`)
        if (old === null || old === undefined) continue
        if (store!.getItem(`och-${key}`) === null) store!.setItem(`och-${key}`, old)
        store!.removeItem(`${prefix}${key}`)
      }
    }
  } catch { /* storage blocked */ }
}
