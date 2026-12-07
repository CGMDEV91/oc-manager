/** Double-click starters for Claude Code with one model. They hold no key: it is asked to the app when they run. */
export type AppInfo = { dir: string; node: string; distro: string }

export function shellLauncher(app: AppInfo, model: string): string {
  return `#!/usr/bin/env bash
# Claude Code with ${model}, through OC Manager. Put this file in the folder you want to work in.
cd "$(dirname "$0")" || exit 1
exec '${app.node}' '${app.dir}/scripts/oc-manager.mjs' claude --model ${model} "$@"
`
}

export function save(name: string, text: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }))
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}

/** A folder typed by the user, as a shell literal and on one line. */
const shLiteral = (v: string) => `'${v.replaceAll("'", `'\\''`)}'`
const oneLine = (v: string) => v.replace(/[\r\n]+/g, ' ').trim().replace(/^"(.*)"$/, '$1')

/** What the dashboard copies: the same short command in every terminal (Command Prompt, PowerShell, Linux, WSL). The
 *  installer puts `oc-manager` on the PATH of each side; on Windows it starts the Windows Claude Code. */
export function claudeCommand(model: string, folder = '', windows = false): string {
  const where = oneLine(folder)
  const dir = !where ? '' : windows ? ` --dir "${where.replaceAll('"', '')}"` : ` --dir ${shLiteral(where)}`
  return `oc-manager claude --model ${model}${dir}`
}

/** Creates a desktop shortcut on Windows for the model; asks for the project folder. */
export const shortcutCommand = (model: string) => `oc-manager claude shortcut --model ${model}`
