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
    'set "FAM_CLAUDE_SETTINGS="',
    `for /f "usebackq tokens=1,2* delims=|" %%A in (\`${ask}\`) do if "%%A"=="FAMENV" set "%%B=%%C"`,
    'if not defined ANTHROPIC_BASE_URL (',
    '  echo Could not get the settings. Check that the app is running and the model is marked Ready.',
    '  pause',
    '  exit /b 1',
    ')',
    'set "FAM_ARGS="',
    'rem The Office hook runs inside WSL and gets these variables from Windows.',
    'if defined FAM_CLAUDE_SETTINGS set FAM_ARGS=--settings "%FAM_CLAUDE_SETTINGS%"',
    'if defined FAM_CLAUDE_SETTINGS set "WSLENV=%WSLENV%:FAM_OFFICE_URL:FAM_API_TOKEN:ANTHROPIC_MODEL"',
    'call claude %FAM_ARGS% %*',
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

/** One paste into PowerShell: asks for the project folder and leaves a shortcut on the desktop. A shortcut starts
 *  cmd.exe itself, so it works even where .cmd files are set to open in an editor. */
export function windowsShortcut(app: AppInfo, model: string, name: string): string {
  const title = `Claude ${name.replace(/[^A-Za-z0-9 ._()-]+/g, ' ').replace(/\s+/g, ' ').trim()}`.slice(0, 80)
  const launcher = windowsLauncher(app, model).split('\r\n').filter((line) => line !== 'cd /d "%~dp0"').join('\n').trimEnd()
  return `& {
Add-Type -AssemblyName System.Windows.Forms
$pick = New-Object System.Windows.Forms.FolderBrowserDialog
$pick.Description = 'Folder where Claude Code will work'
if ($pick.ShowDialog() -ne 'OK') { Write-Host 'Cancelled. Nothing was created.'; return }
$store = Join-Path $env:LOCALAPPDATA 'oc-manager-launchers'
New-Item -ItemType Directory -Force $store | Out-Null
$file = Join-Path $store 'claude-${model}.cmd'
$text = @'
${launcher}
'@
[IO.File]::WriteAllText($file, ($text -replace "\`r?\`n", "\`r\`n") + "\`r\`n")
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) '${title}.lnk'))
$link.TargetPath = $env:ComSpec
$link.Arguments = '/c "' + $file + '"'
$link.WorkingDirectory = $pick.SelectedPath
$link.Save()
Write-Host "Done: '${title}' is on your desktop and works in $($pick.SelectedPath)"
}
`
}
