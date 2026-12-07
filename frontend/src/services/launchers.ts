/** Double-click starters for Claude Code with one model. They hold no key: it is asked to the app when they run. */
export type AppInfo = { dir: string; node: string; distro: string }

export function windowsLauncher(app: AppInfo, model: string): string {
  const ask = `wsl.exe -d ${app.distro} -- bash -lic "'${app.node}' '${app.dir}/scripts/oc-manager.mjs' claude env --model ${model}"`
  return [
    '@echo off',
    `rem Claude Code with ${model}, through OC Manager. Put this file in the folder you want to work in.`,
    'setlocal',
    'cd /d "%~dp0"',
    'set "ANTHROPIC_BASE_URL="',
    'set "ANTHROPIC_API_KEY="',
    'set "OCM_CLAUDE_SETTINGS="',
    `for /f "usebackq tokens=1,2* delims=|" %%A in (\`${ask}\`) do if "%%A"=="OCMENV" set "%%B=%%C"`,
    'if not defined ANTHROPIC_BASE_URL (',
    '  echo Could not get the settings. Check that the app is running and the model is marked Ready.',
    '  pause',
    '  exit /b 1',
    ')',
    'set "OCM_ARGS="',
    'rem The Office hook runs inside WSL and gets these variables from Windows.',
    'if defined OCM_CLAUDE_SETTINGS set OCM_ARGS=--settings "%OCM_CLAUDE_SETTINGS%"',
    'if defined OCM_CLAUDE_SETTINGS set "WSLENV=%WSLENV%:OCM_OFFICE_URL:OCM_API_TOKEN:ANTHROPIC_MODEL"',
    'call claude %OCM_ARGS% %*',
    'if errorlevel 1 pause',
    '',
  ].join('\r\n')
}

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

/** A PowerShell script as ONE line that works where it is pasted: PowerShell, Command Prompt or Windows Terminal. The
 *  script travels as UTF-16LE base64, so no quote or line break of it reaches the shell. Command Prompt takes at most
 *  8191 characters on a line. */
export function anyWindowsShell(script: string): string {
  const units = Array.from({ length: script.length }, (_, i) => script.charCodeAt(i))
  let bytes = ''
  for (const u of units) bytes += String.fromCharCode(u & 0xff, u >> 8)
  return `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${btoa(bytes)}`
}

/** One paste into any Windows terminal: asks for the project folder and leaves a shortcut on the desktop. A shortcut
 *  starts cmd.exe itself, so it works even where .cmd files are set to open in an editor. */
export function windowsShortcut(app: AppInfo, model: string, name: string): string {
  return anyWindowsShell(windowsShortcutScript(app, model, name))
}

export function windowsShortcutScript(app: AppInfo, model: string, name: string): string {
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

/** A folder typed by the user, as a literal: PowerShell also reads typographic quotes as single quotes. */
const psLiteral = (v: string) => `'${v.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`
const shLiteral = (v: string) => `'${v.replaceAll("'", `'\\''`)}'`
const oneLine = (v: string) => v.replace(/[\r\n]+/g, ' ').trim().replace(/^"(.*)"$/, '$1')

/** One paste into any Windows terminal that starts Claude Code with the model, here or in `folder`. It runs in a
 *  PowerShell of its own, so the terminal is back on the subscription when Claude closes. */
export function windowsCommand(app: AppInfo, model: string, folder = ''): string {
  return anyWindowsShell(windowsCommandScript(app, model, folder))
}

export function windowsCommandScript(app: AppInfo, model: string, folder = ''): string {
  const where = oneLine(folder)
  return `& {
${where ? `Set-Location -LiteralPath ${psLiteral(where)} -ErrorAction Stop\n` : ''}$old = @{}
function keep($n) { if (-not $old.ContainsKey($n)) { $old[$n] = [Environment]::GetEnvironmentVariable($n) } }
try {
keep 'ANTHROPIC_API_KEY'; keep 'ANTHROPIC_BASE_URL'; keep 'OCM_CLAUDE_SETTINGS'; keep 'WSLENV'
$env:ANTHROPIC_API_KEY = $null; $env:ANTHROPIC_BASE_URL = $null; $env:OCM_CLAUDE_SETTINGS = $null
foreach ($line in (wsl.exe -d ${app.distro} -- bash -lic "'${app.node}' '${app.dir}/scripts/oc-manager.mjs' claude env --model ${model}")) {
  $p = $line -split '\\|', 3
  if ($p[0] -eq 'OCMENV') { keep $p[1]; Set-Item "env:$($p[1])" $p[2] }
}
if (-not $env:ANTHROPIC_BASE_URL) { Write-Host 'Could not get the settings. Check that the app is running and the model is enabled.'; return }
$extra = @()
if ($env:OCM_CLAUDE_SETTINGS) { $extra = '--settings', $env:OCM_CLAUDE_SETTINGS; $env:WSLENV = "$($env:WSLENV):OCM_OFFICE_URL:OCM_API_TOKEN:ANTHROPIC_MODEL" }
claude @extra
} finally {
foreach ($n in @($old.Keys)) { [Environment]::SetEnvironmentVariable($n, $old[$n]) }
}
}
`
}

/** The same for a terminal of Linux or WSL. */
export function shellCommand(app: AppInfo, model: string, folder = ''): string {
  const where = oneLine(folder)
  return `${where ? `cd ${shLiteral(where)} && ` : ''}'${app.node}' '${app.dir}/scripts/oc-manager.mjs' claude --model ${model}`
}
