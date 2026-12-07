/** Before 0.4.0 the dashboard saved its preferences under fam-* keys. They move to ocm-* once, so the theme, the
 *  sidebar, the open sections and the office view stay as the user left them. */
export const RENAMED = ['theme', 'sidebar', 'accordion', 'office-view', 'office-sound']

export function migrateStorage(store: Storage | undefined = globalThis.localStorage): void {
  try {
    for (const key of RENAMED) {
      const old = store?.getItem(`fam-${key}`)
      if (old === null || old === undefined) continue
      if (store!.getItem(`ocm-${key}`) === null) store!.setItem(`ocm-${key}`, old)
      store!.removeItem(`fam-${key}`)
    }
  } catch { /* storage blocked */ }
}
