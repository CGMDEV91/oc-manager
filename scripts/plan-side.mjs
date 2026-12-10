// Which side of the computer a plan's usage was read on: Windows or WSL (or plain Linux / macOS). On a Windows
// computer with WSL, Claude Code and Codex can be logged in with a different account on each side, so the dashboard
// keeps each side's figures apart and shows the one chosen in Settings.
import os from 'node:os'

export const HOST = process.platform === 'win32' ? 'windows' : /microsoft/i.test(os.release()) ? 'wsl' : process.platform === 'darwin' ? 'mac' : 'linux'

/** The side a file of Claude Code or Codex lives on, from its path: `C:\…` or `\\…` is Windows, `/…` is this side
 *  (or WSL, seen from Windows). Null when there is no path to go by. */
export function sideOf(file, host = HOST) {
  if (typeof file !== 'string' || !file) return null
  if (/^[A-Za-z]:[\\/]/.test(file)) return 'windows'
  if (/^\\\\wsl(\.localhost|\$)\\/i.test(file)) return 'wsl'
  if (file.startsWith('\\\\')) return 'windows'
  if (file.startsWith('/mnt/') && host === 'wsl' && /^\/mnt\/[a-z]\//.test(file)) return 'windows'
  return file.startsWith('/') ? (host === 'windows' ? 'wsl' : host) : null
}
