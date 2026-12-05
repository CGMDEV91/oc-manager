/** Double-click starters for Claude Code with one model. They hold no key: it is asked to the app when they run. */
export type AppInfo = { dir: string; node: string; distro: string }

export function windowsLauncher(app: AppInfo, model: string): string {
  const ask = `wsl.exe -d ${app.distro} -- bash -lic "'${app.node}' '${app.dir}/scripts/oc-manager.mjs' claude env --model ${model}"`
  return [
    '@echo off',
    `rem Claude Code with ${model}, through OpenCode Accounts Manager. Put this file in the folder you want to work in.`,
    'setlocal',
    'cd /d "%~dp0"',
    'set "ANTHROPIC_BASE_URL="',
    'set "ANTHROPIC_API_KEY="',
    `for /f "usebackq tokens=1,2* delims=|" %%A in (\`${ask}\`) do if "%%A"=="FAMENV" set "%%B=%%C"`,
    'if not defined ANTHROPIC_BASE_URL (',
    '  echo Could not get the settings. Check that the app is running and the model is marked Ready.',
    '  pause',
    '  exit /b 1',
    ')',
    'call claude %*',
    'if errorlevel 1 pause',
    '',
  ].join('\r\n')
}

export function shellLauncher(app: AppInfo, model: string): string {
  return `#!/usr/bin/env bash
# Claude Code with ${model}, through OpenCode Accounts Manager. Put this file in the folder you want to work in.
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
