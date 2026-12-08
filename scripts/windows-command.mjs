// The `oc-manager` command on Windows (%USERPROFILE%\.local\bin\oc-manager.cmd). It is a fixed template: the same text
// for every model, so what the dashboard copies is just `oc-manager claude --model <id>`, which works in Command Prompt,
// PowerShell and Windows Terminal alike. When the app lives in WSL, `claude` must start the Windows Claude Code, not the
// one in WSL: the file asks the app for the environment (`claude env`) and starts claude.exe in this console, inside
// setlocal, so the terminal is back on the subscription when Claude closes. Everything else runs the CLI in WSL.
export const SIGNATURE = 'rem Written by the OC Manager installer'

/** The Windows file when the app lives in WSL. */
export function wslWindowsCommand({ distro, root, node }) {
  const cli = `wsl.exe -d ${distro} --cd "${root}" -- "${node}" scripts/oc-manager.mjs`
  return [
    '@echo off',
    `${SIGNATURE}: oc-manager runs in WSL; "oc-manager claude" starts Claude Code here, through the app.`,
    'if /i not "%~1"=="claude" goto cli',
    'for %%S in (models desktop delegate office limits env shortcut help) do if /i "%~2"=="%%S" goto cli',
    'setlocal',
    'set "OCM_PASS="',
    'set "OCM_DIR="',
    'shift',
    ':args',
    'if "%~1"=="" goto run',
    'if /i "%~1"=="--dir" (',
    '  set "OCM_DIR=%~2"',
    '  shift',
    '  shift',
    '  goto args',
    ')',
    'set OCM_PASS=%OCM_PASS% %1',
    'shift',
    'goto args',
    ':run',
    'if defined OCM_DIR cd /d "%OCM_DIR%" || exit /b 1',
    'set "ANTHROPIC_BASE_URL="',
    'set "ANTHROPIC_API_KEY="',
    'set "OCM_CLAUDE_SETTINGS="',
    'set "OCM_REST="',
    `for /f "usebackq tokens=1,2* delims=|" %%A in (\`${cli} claude env%OCM_PASS%\`) do (`,
    '  if "%%A"=="OCMENV" set "%%B=%%C"',
    '  if "%%A"=="OCMREST" set "OCM_REST=%%B"',
    '  if not "%%A"=="OCMENV" if not "%%A"=="OCMREST" if not "%%A"=="FAMENV" echo(%%A',
    ')',
    'if not defined ANTHROPIC_BASE_URL exit /b 1',
    'set "OCM_ARGS="',
    'rem The Office hook runs inside WSL and gets these variables from Windows.',
    'if defined OCM_CLAUDE_SETTINGS set OCM_ARGS=--settings "%OCM_CLAUDE_SETTINGS%"',
    'if defined OCM_CLAUDE_SETTINGS set "WSLENV=%WSLENV%:OCM_OFFICE_URL:OCM_API_TOKEN:ANTHROPIC_MODEL"',
    'call claude %OCM_ARGS% %OCM_REST%',
    'exit /b %errorlevel%',
    ':cli',
    `${cli} %*`,
    '',
  ].join('\r\n')
}

/** The Windows file when the app lives on Windows: the CLI itself starts the Windows Claude Code. */
export function nativeWindowsCommand({ node, script }) {
  return ['@echo off', `${SIGNATURE}.`, `"${node}" "${script}" %*`, ''].join('\r\n')
}

/** Claude Code's own arguments as one Windows command line: each quoted when it needs it. */
export function windowsArgs(args) {
  return args.map((a) => (/^[A-Za-z0-9_\-=.,:/@+]+$/.test(a) ? a : `"${a.replace(/"/g, '""')}"`)).join(' ')
}
