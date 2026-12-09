#!/usr/bin/env node
// Console installer: one run configures the server and every OpenCode it finds (Windows and WSL/Linux).
//   install-och.sh | install-och.cmd              interactive install / update
//   install-och.sh --check                    check requirements and detect OpenCode, changes nothing
//   install-och.sh --uninstall                remove everything the installer added; asks about your data
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { claudeHomes, limitsStatusLine, officePlugin, pluginState } from './claude-office-plugin.mjs'
import { codexOffice } from './codex-office-plugin.mjs'
import { DEFAULT_USER, PASSWORD_NOTICE, passwordProblem, userName } from './dashboard-account.mjs'
import { checks, printChecks, printFixes } from './doctor.mjs'
import { migrateBeforeStart, removeLegacyContainers, removeLegacyImages, withLegacy } from './och-migration.mjs'
import { currentVersion, writeState } from './version.mjs'
import { nativeWindowsCommand, wslWindowsCommand } from './windows-command.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENV_FILE = path.join(ROOT, '.env')
const args = new Set(process.argv.slice(2))
const CHECK = args.has('--check'), UNINSTALL = args.has('--uninstall')
const COMMANDS_ONLY = args.has('--commands')   // only the och / oc-manager commands: what `och start` runs after an update
const HOST = process.platform === 'win32' ? 'windows' : /microsoft/i.test(os.release()) ? 'wsl' : 'linux'
const VARS = ['OCH_API_TOKEN', 'OPENCODE_CONFIG']
const LEGACY_VARS = ['OCM_API_TOKEN', 'FAM_API_TOKEN']   // its names before OpenCode Harbor and before 0.4.0: removed when the installer sets the new one
const MARK = ['# >>> opencode-accounts-manager >>>', '# <<< opencode-accounts-manager <<<']

// ---------------------------------------------------------------- console
const tty = process.stdout.isTTY
const color = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : s)
const bold = color(1), dim = color(2), red = color(31), green = color(32), yellow = color(33), cyan = color(36)
const ok = (s) => console.log(`  ${green('✔')} ${s}`)
const warn = (s) => console.log(`  ${yellow('!')} ${s}`)
const fail = (s) => console.log(`  ${red('✘')} ${s}`)
let stepNo = 0
const step = (title) => console.log(`\n${cyan(bold(`[${++stepNo}]`))} ${bold(title)}`)
const banner = (title) => console.log(cyan(`╭${'─'.repeat(title.length + 4)}╮\n│  ${bold(title)}  │\n╰${'─'.repeat(title.length + 4)}╯`))

function ask(question, { def = '', secret = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    const prompt = `  ${cyan('?')} ${question}${def ? ` ${cyan(`[${def}]`)}` : ''}: `
    if (secret) rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s) }
    // A password is kept exactly as typed.
    rl.question(prompt, (a) => { rl.close(); if (secret) process.stdout.write('\n'); resolve(secret ? a : a.trim() || def) })
  })
}
const confirm = async (q, def = true) => /^y/i.test(await ask(`${q} (y/n)`, { def: def ? 'y' : 'n' }))

// ---------------------------------------------------------------- processes
function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', timeout: 90_000, ...opts })
  return { ok: r.status === 0, out: `${r.stdout || ''}`.replace(/\r|\0/g, '').trim(), err: `${r.stderr || ''}`.replace(/\r|\0/g, '').trim() }
}
// PowerShell on the Windows side (works from Windows and from WSL). Values travel in env vars, not in the command line.
function powershell(script, vars = {}) {
  const env = { ...process.env, ...vars }
  if (HOST === 'wsl') env.WSLENV = [process.env.WSLENV, ...Object.keys(vars).map((k) => `${k}/w`)].filter(Boolean).join(':')
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env, cwd: HOST === 'wsl' ? '/mnt/c' : undefined })
}
let distro = null
// Bash on the Unix side: local on Linux/WSL, through wsl.exe from Windows.
function bash(script) {
  if (HOST !== 'windows') return run('bash', ['-s'], { input: script })
  return run('wsl.exe', ['-d', distro, '--', 'bash', '-s'], { input: script })
}
const wslPath = (winPath) => winPath.replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`).replace(/\\/g, '/')

// ---------------------------------------------------------------- detection
function detectWindows() {
  const r = powershell(`
    $o = (Get-Command opencode -ErrorAction SilentlyContinue | Select-Object -First 1)
    $d = '@opencode-aidesktop','OpenCode','ai.opencode.desktop' | ForEach-Object { Join-Path $env:LOCALAPPDATA "Programs\\$_" } | Where-Object { Test-Path $_ }
    @{ home = $env:USERPROFILE; cli = if ($o) { $o.Source } else { '' }; version = if ($o) { (& $o.Source --version | Out-String).Trim() } else { '' };
       desktop = [bool]$d; config = [Environment]::GetEnvironmentVariable('OPENCODE_CONFIG','User') } | ConvertTo-Json -Compress`)
  if (!r.ok) return null
  try { return { kind: 'windows', label: 'Windows', ...JSON.parse(r.out.split('\n').pop()) } } catch { return null }
}
function detectUnix() {
  if (HOST === 'windows') {
    const list = run('wsl.exe', ['-l', '-q'], { env: { ...process.env, WSL_UTF8: '1' } })
    distro = list.ok ? list.out.split('\n').map((s) => s.trim()).find((s) => s && !s.startsWith('docker-desktop')) : null
    if (!distro) return null
  }
  const r = bash(`
    export PATH="$HOME/.opencode/bin:$HOME/.local/bin:$PATH"
    c=$(command -v opencode); case "$c" in /mnt/*) c=;; esac
    d=; { command -v opencode-desktop || ls /usr/bin/OpenCode /opt/OpenCode; } >/dev/null 2>&1 && d=1
    printf '%s\\n' "$HOME" "$c" "$([ -n "$c" ] && "$c" --version 2>/dev/null | tail -1)" "$d" "$(bash -ic 'printf %s "$OPENCODE_CONFIG"' 2>/dev/null)"`)
  if (!r.ok && !r.out) return null
  const [home, cli = '', version = '', desktop = '', config = ''] = r.out.split('\n')
  const kind = HOST === 'linux' ? 'linux' : 'wsl'
  return { kind, label: HOST === 'windows' ? `WSL (${distro})` : kind === 'wsl' ? 'WSL' : 'Linux', home, cli, version, desktop: !!desktop, config }
}
const hasOpenCode = (t) => t && (t.cli || t.desktop)

async function api(method, route, token, body) {
  const res = await fetch(`http://127.0.0.1:${port()}${route}`, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000),
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const serverUp = () => fetch(`http://127.0.0.1:${port()}/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)

// ---------------------------------------------------------------- .env
/** The .env settings; names from before 0.4.0 (FAM_*) read as OCH_*. */
function readEnv() {
  if (!fs.existsSync(ENV_FILE)) return {}
  return withLegacy(Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])))
}
const port = () => readEnv().OCH_PORT || '8787'
function writeEnv(values) {
  let text = fs.readFileSync(fs.existsSync(ENV_FILE) ? ENV_FILE : path.join(ROOT, '.env.example'), 'utf8')
  for (const [k, v] of Object.entries(values)) {
    const line = new RegExp(`^${k}=.*$`, 'm')
    text = line.test(text) ? text.replace(line, () => `${k}=${v}`) : `${text.replace(/\n?$/, '\n')}${k}=${v}\n`
  }
  fs.writeFileSync(ENV_FILE, text, { mode: 0o600 })
}
const urlSafe = () => randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')

// ---------------------------------------------------------------- client environment
function setWindowsVar(name, value) {
  return powershell(`[Environment]::SetEnvironmentVariable('${name}', $(if ($env:OCH_SET_VALUE) { $env:OCH_SET_VALUE } else { $null }), 'User')`,
    { OCH_SET_VALUE: value }).ok
}
function setUnixVars(values) {
  const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`
  const block = values ? [MARK[0], ...Object.entries(values).map(([k, v]) => `export ${k}=${q(v)}`), MARK[1]].join('\n') : ''
  return bash(`
    for f in "$HOME/.profile" "$HOME/.bashrc" "$HOME/.zshrc"; do
      [ -f "$f" ] || [ "$f" = "$HOME/.profile" ] || continue
      touch "$f"; sed -i '/^${MARK[0]}$/,/^${MARK[1]}$/d' "$f"
      ${block ? `cat >> "$f" <<'OCH_BLOCK'\n${block}\nOCH_BLOCK` : ':'}
    done`).ok
}

// ---------------------------------------------------------------- och command
const CMD_MARK = ['# >>> och command >>>', '# <<< och command <<<']
const OLD_CMD_MARK = ['# >>> oc-manager command >>>', '# <<< oc-manager command <<<']   // before OpenCode Harbor
const OLD_HOME_VAR = 'OC_MANAGER_HOME'
const HOME_VAR = 'OCH_HOME' // where this copy lives, so nobody has to remember the folder
const shq = (s) => `'${s.replace(/'/g, `'\\''`)}'`
const winBin = (win) => `${win.home}\\.local\\bin`

/** Puts `och` on the PATH of every side that exists. Each wrapper runs the CLI where the server lives. */
function installCommand(win, unix) {
  const done = []
  if (unix) {
    const folder = HOST === 'windows' ? wslPath(ROOT) : ROOT
    const target = HOST === 'windows'
      ? `cd /mnt/c && exec cmd.exe /c '${winBin(win)}\\och.cmd' "$@"`        // repository on Windows
      : `exec ${shq(process.execPath)} ${shq(path.join(ROOT, 'scripts', 'och.mjs'))} "$@"`
    const r = bash(`
      mkdir -p "$HOME/.local/bin"
      cat > "$HOME/.local/bin/och" <<'OCH_WRAPPER'
#!/usr/bin/env bash
${target}
OCH_WRAPPER
      chmod 755 "$HOME/.local/bin/och"
      cat > "$HOME/.local/bin/oc-manager" <<'OCH_OLD_WRAPPER'
#!/usr/bin/env bash
${target.replace('och.cmd', 'oc-manager.cmd').replace('och.mjs', 'oc-manager.mjs')}
OCH_OLD_WRAPPER
      chmod 755 "$HOME/.local/bin/oc-manager"
      for f in "$HOME/.profile" "$HOME/.bashrc" "$HOME/.zshrc"; do
        [ -f "$f" ] || [ "$f" = "$HOME/.profile" ] || continue
        touch "$f"; sed -i '/^${CMD_MARK[0]}$/,/^${CMD_MARK[1]}$/d;/^${OLD_CMD_MARK[0]}$/,/^${OLD_CMD_MARK[1]}$/d' "$f"
        printf '%s\\n' '${CMD_MARK[0]}' 'case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac' ${shq(`export ${HOME_VAR}=${shq(folder)}`)} '${CMD_MARK[1]}' >> "$f"
      done`)
    if (r.ok) done.push(unix.label)
  }
  if (win) {
    const text = HOST === 'windows'
      ? nativeWindowsCommand({ node: process.execPath, script: path.join(ROOT, 'scripts', 'och.mjs') })
      : wslWindowsCommand({ distro: process.env.WSL_DISTRO_NAME, root: ROOT, node: process.execPath })   // repository in WSL
    const dir = HOST === 'windows' ? winBin(win) : wslPath(winBin(win))
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'och.cmd'), text)
    fs.writeFileSync(path.join(dir, 'oc-manager.cmd'), text.replaceAll('och.mjs', 'oc-manager.mjs'))   // the old command, kept until 1.0
    const r = powershell(`
      $bin = Join-Path $env:USERPROFILE '.local\\bin'
      $p = [Environment]::GetEnvironmentVariable('Path','User')
      if (-not (($p -split ';') -contains $bin)) { [Environment]::SetEnvironmentVariable('Path', (@($p, $bin) | Where-Object { $_ }) -join ';', 'User') }`)
    setWindowsVar(HOME_VAR, HOST === 'windows' ? ROOT : run('wslpath', ['-w', ROOT]).out)
    setWindowsVar(OLD_HOME_VAR, '')
    if (r.ok) done.push('Windows')
  }
  return done
}
function removeCommand(win, unix) {
  if (unix) bash(`rm -f "$HOME/.local/bin/och" "$HOME/.local/bin/oc-manager"; for f in "$HOME/.profile" "$HOME/.bashrc" "$HOME/.zshrc"; do [ -f "$f" ] && sed -i '/^${CMD_MARK[0]}$/,/^${CMD_MARK[1]}$/d;/^${OLD_CMD_MARK[0]}$/,/^${OLD_CMD_MARK[1]}$/d' "$f"; done; true`)
  if (win) {
    for (const f of ['och.cmd', 'oc-manager.cmd']) fs.rmSync(path.join(HOST === 'windows' ? winBin(win) : wslPath(winBin(win)), f), { force: true })
    setWindowsVar(HOME_VAR, '')
  }
}

// ---------------------------------------------------------------- uninstall
/** Removes what the installer added. The user decides whether the local data stays. Never touches opencode.json,
 *  and never deletes the project folder (it may hold the user's own changes): it prints the command instead. */
async function uninstall(win, unix) {
  const env = readEnv()
  const configDirs = [path.join(env.OCH_HOST_CONFIG_DIR || path.join(os.homedir(), '.config'), 'opencode-accounts-manager'), env.OCH_EXTRA_OUT_DIR]
    .filter((d) => d && fs.existsSync(d))
  const data = ['.env', 'data', 'backups', 'accounts.local.json'].map((n) => path.join(ROOT, n)).filter((f) => fs.existsSync(f))

  step('What will be removed')
  console.log('  - The containers and images of the app')
  console.log('  - The variables OCH_API_TOKEN and OPENCODE_CONFIG, and the och command')
  console.log('  - The Office plugin of your Claude Code, if you connected it')
  configDirs.forEach((d) => console.log(`  - The generated OpenCode config in ${d}`))
  console.log(dim('  Your opencode.json is not touched.'))

  step('Your local data')
  if (data.length) {
    data.forEach((f) => console.log(`  ${yellow('!')} ${f}`))
    console.log(dim('  Accounts, encrypted API keys, usage history, backups and OCH_MASTER_KEY (needed to read them).'))
  } else ok('No local data in this folder')
  let keep = !data.length || await confirm('Keep these files?', true)
  if (!keep) {
    console.log(red(bold('  They will be deleted for good. This cannot be undone.')))
    if (await ask('Type DELETE to confirm, anything else keeps them') !== 'DELETE') { keep = true; ok('Your data will be kept') }
  }
  if (!await confirm('Uninstall now?', false)) { console.log(dim('\n  Nothing was changed.')); return 0 }

  step('Removing')
  const compose = spawnSync('docker', ['compose', 'down', '--rmi', 'all', '--remove-orphans'], { cwd: ROOT, stdio: 'inherit' })
  if (compose.status !== 0) { fail('Could not remove the containers (is Docker running?). Nothing else was changed.'); return 1 }
  removeLegacyContainers(ROOT), removeLegacyImages()   // left by an install from before 0.4.0
  ok('Containers and images removed')
  if (win) {
    // Only what points at this app: an OPENCODE_CONFIG of your own stays.
    if (!win.config || win.config.includes('opencode-accounts-manager')) [...VARS, ...LEGACY_VARS].forEach((v) => setWindowsVar(v, ''))
    ok('Windows user variables removed')
  }
  if (unix) setUnixVars(null), ok(`${unix.label}: shell profile cleaned`)
  removeCommand(win, unix), ok('och command removed')
  if (officePlugin('remove', { host: HOST, root: ROOT }).some(([, r]) => r === 'removed')) ok('Office plugin removed from Claude Code')
  if (limitsStatusLine('remove', { host: HOST, root: ROOT }).some(([, r]) => r === 'removed')) ok('Status line removed from Claude Code')
  if (codexOffice('remove', { host: HOST, root: ROOT }).some(([, r]) => r === 'removed')) ok('Hooks removed from Codex')
  for (const dir of configDirs) {
    fs.rmSync(path.join(dir, 'opencode.json'), { force: true })
    // The Office plugin: only the files the app wrote.
    for (const plugin of ['och-office', 'ocm-office', 'fam-office'].map((p) => path.join(dir, 'plugins', p))) {   // ocm-office and fam-office: the old names
      for (const name of ['index.js', 'package.json', 'config.json']) fs.rmSync(path.join(plugin, name), { force: true })
      for (const empty of [plugin, path.dirname(plugin)]) try { fs.rmdirSync(empty) } catch { /* absent, or has other files */ }
    }
    try { fs.rmdirSync(dir) } catch { warn(`${dir} has other files: left in place`) }
  }
  if (configDirs.length) ok('Generated OpenCode config removed')
  if (!keep) {
    let failed = false
    for (const f of data) {
      try { fs.rmSync(f, { recursive: true, force: true }) } catch (e) { failed = true; fail(`Could not delete ${f}: ${e.code}`) }
    }
    if (!failed) ok('Local data deleted')
  }

  step('Done')
  if (keep && data.length) console.log('  Your data stays in this folder. Running the installer here again brings your accounts back.')
  console.log('  Close your terminals and quit OpenCode Desktop so the removed variables are forgotten.')
  console.log(`  To remove the program files too:\n    ${cyan(`cd .. && rm -rf "${ROOT}"`)}`)
  if (keep && data.length) console.log(yellow('  That command would also delete the data you chose to keep: copy it elsewhere first.'))
  return 0
}

// ---------------------------------------------------------------- main
async function main() {
  if (COMMANDS_ONLY) {
    const done = installCommand(HOST === 'linux' ? null : detectWindows(), detectUnix())
    return done.length ? 0 : 1
  }
  banner(`OpenCode Harbor ${UNINSTALL ? 'uninstaller' : 'installer'}`)

  // A clone inside WSL must be installed from WSL: Windows Docker would start a second, conflicting server.
  const wslClone = HOST === 'windows' && /^(\\\\wsl(\.localhost|\$)\\|[A-Z]:\\home\\)/i.test(ROOT)
  if (wslClone && !CHECK) {
    fail('This copy lives inside WSL. Run the installer from WSL (it configures Windows too):')
    console.log('    wsl --cd <repository folder in Linux> -- bash -ic ./install-och.sh')
    return 1
  }

  const up = await serverUp()
  if (!UNINSTALL) {
    step('Checking requirements')
    const found = await checks({ ports: [port(), readEnv().OCH_DASHBOARD_PORT || '8788'], running: up })
    printChecks(found)
    const ready = printFixes(found)
    if (!ready && !CHECK) {
      fail('Nothing was changed. Install the items above, then close this terminal and open a new one (so it finds them) and run the installer again:')
      console.log(`      ${HOST === 'windows' ? 'install-och.cmd' : './install-och.sh'}`)
      return 1
    }
  }

  step('Looking for OpenCode')
  const win = HOST === 'linux' ? null : detectWindows()
  const unix = detectUnix()
  const targets = [win, unix].filter(Boolean)
  for (const t of targets) {
    if (!hasOpenCode(t)) { warn(`${t.label}: OpenCode not found`); continue }
    ok(`${t.label}: terminal ${t.cli ? t.version : 'no'}, desktop ${t.desktop ? 'yes' : 'no'}`)
  }
  up ? ok(`A server is already answering on port ${port()}`) : ok('No server running yet')
  if (CHECK) { console.log(dim('\n  --check: nothing was changed.')); return 0 }
  if (!process.stdin.isTTY) { fail('Run the installer in an interactive terminal'); return 1 }

  if (UNINSTALL) return uninstall(win, unix)

  // Checked before installing anything, so the command never points at a second, conflicting copy.
  let env = readEnv()
  if (up && (!env.OCH_API_TOKEN || (await api('GET', '/v1/models', env.OCH_API_TOKEN)).status !== 200)) {
    fail(`Port ${port()} belongs to a server installed from another folder (maybe on the other side, Windows/WSL).`)
    console.log('    Run the installer from that folder: it configures both sides.')
    return 1
  }

  // Installed first and without asking: it is how the app is managed and removed from any folder,
  // also when a later step fails.
  step('The och command')
  const command = installCommand(win, unix)
  command.length ? ok(`Installed in ${command.join(' and ')}. Remove the app from any folder with: och uninstall`)
    : warn(`Could not install it. Use ${path.join(ROOT, HOST === 'windows' ? 'install-och.cmd' : 'install-och.sh')} --uninstall`)

  const clients = []
  step('Choose where to enable the models')
  for (const t of targets.filter(hasOpenCode)) if (await confirm(`Enable in ${t.label}?`)) clients.push(t)
  if (!clients.length) warn('No OpenCode selected: only the server will be set up')

  // Before reading the secrets: an install from before 0.4.0 has them as FAM_* and must keep them.
  if (migrateBeforeStart({ root: ROOT, host: HOST, ok, warn, title: step }).changed) env = readEnv()

  step('Server configuration')
  if (!env.OCH_MASTER_KEY) {
    writeEnv({ OCH_MASTER_KEY: urlSafe(), OCH_API_TOKEN: `och-${urlSafe().replace(/=/g, '')}`, OCH_ADMIN_TOKEN: `adm-${urlSafe().replace(/=/g, '')}` })
    ok('.env created with new secrets')
    warn('Keep a copy of OCH_MASTER_KEY: without it, stored keys and backups cannot be read')
    writeEnv({ OCH_TIMEZONE: await ask('Time zone', { def: Intl.DateTimeFormat().resolvedOptions().timeZone }) })
  } else ok('.env found: secrets kept')

  const home = os.homedir()
  const configDir = path.join(home, '.config')
  const majors = new Set(clients.filter((c) => c.version).map((c) => (parseInt(c.version, 10) >= 2 ? 'v2' : 'v1')))
  if (majors.size > 1) warn('OpenCode 1.x and 2.x found: generating the 1.x format (change it in dashboard Settings)')
  const values = { OCH_OPENCODE_FORMAT: majors.size === 1 ? [...majors][0] : 'v1', OCH_HOST_CONFIG_DIR: configDir.replace(/\\/g, '/'), OCH_EXTRA_OUT_DIR: '', OCH_EXTRA_GLOBAL_DIR: '' }
  // Server in WSL + OpenCode on Windows: write a native Windows copy of the config too.
  if (HOST === 'wsl' && clients.includes(win)) {
    values.OCH_EXTRA_OUT_DIR = `${wslPath(win.home)}/.config/opencode-accounts-manager`
    values.OCH_EXTRA_GLOBAL_DIR = `${wslPath(win.home)}/.config/opencode`
  }

  console.log(dim('\n  Inside the open project OpenCode already reads files. For folders it considers external (e.g. WSL paths in'))
  console.log(dim('  Windows Desktop) you can pre-authorize ONE development folder: every model can then read and edit it without'))
  console.log(dim('  asking, and free tiers may send that content to the provider. Empty or "none" = keep asking.'))
  const previous = readEnv().OCH_OPENCODE_ALLOWED_DIRS || ''
  const answer = await ask('Folder to authorize', { def: previous })
  const folder = answer && answer !== 'none' ? path.resolve(answer.replace(/^~(?=$|\/|\\)/, home)) : ''
  if (folder && [path.parse(folder).root, home].includes(folder)) { fail('Choose a project folder, not the disk root or your home'); return 1 }
  values.OCH_OPENCODE_ALLOWED_DIRS = folder
  // Search tools skip git-excluded folders; a parent .ignore re-includes .ai for every repo below, without touching git.
  if (folder && await confirm(`Let searches see git-excluded .ai folders under ${folder}?`)) {
    const file = path.join(folder, '.ignore')
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    if (!/^!\.ai\/?\r?$/m.test(text)) fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}!.ai\n`)
    ok(`${file} includes .ai`)
  }
  console.log(dim('\n  Own bundles (Installed page) can put agents and skills into chosen projects only. They are written inside'))
  console.log(dim('  ONE projects folder, which the server then reads and writes (only its own files). Empty or "none" = bundles are global only.'))
  const lastProjects = readEnv().OCH_PROJECTS_DIR || folder || ''
  const projectsAnswer = await ask('Projects folder', { def: lastProjects })
  const projects = projectsAnswer && projectsAnswer !== 'none' ? path.resolve(projectsAnswer.replace(/^~(?=$|\/|\\)/, home)) : ''
  if (projects && [path.parse(projects).root, home].includes(projects)) { fail('Choose the folder that holds your projects, not the disk root or your home'); return 1 }
  if (projects) fs.mkdirSync(projects, { recursive: true })
  values.OCH_PROJECTS_DIR = projects.replace(/\\/g, '/')
  values.OCH_OPENCODE_EXTRA_ALLOWED_DIRS = ''
  if (folder && HOST === 'wsl' && clients.includes(win)) {
    // Windows sees WSL folders in two spellings (CLI: \\wsl.localhost\..., Desktop: C:\wsl.localhost\...).
    const unc = run('wslpath', ['-w', folder]).out
    values.OCH_OPENCODE_EXTRA_ALLOWED_DIRS = unc.startsWith('\\\\') ? `${unc};C:${unc.slice(1)}` : unc
  }
  if (process.getuid) Object.assign(values, { OCH_UID: process.getuid(), OCH_GID: process.getgid() })
  if (readEnv().OCH_OPENCODE_TOKEN_ENV) values.OCH_OPENCODE_TOKEN_ENV = 'OCH_API_TOKEN'   // set again below for every OpenCode
  writeEnv(values)
  for (const dir of [path.join(ROOT, 'data', 'extra-out'), path.join(ROOT, 'data', 'extra-global'), path.join(configDir, 'opencode'),
    path.join(configDir, 'opencode-accounts-manager'), values.OCH_EXTRA_OUT_DIR, values.OCH_EXTRA_GLOBAL_DIR]) if (dir) fs.mkdirSync(dir, { recursive: true })

  step('Building and starting containers (first time takes a few minutes)')
  const legacy = removeLegacyContainers(ROOT)
  if (legacy.length) ok(`Old containers removed: ${legacy.join(', ')}`)
  const compose = spawnSync('docker', ['compose', 'up', '-d', '--build', '--wait'], { cwd: ROOT, stdio: 'inherit' })
  if (compose.status !== 0) { fail('docker compose failed (see the output above)'); return 1 }
  ok('Backend and dashboard healthy')
  removeLegacyImages()
  writeState(ROOT)   // och start rebuilds only when the code changes after this
  env = readEnv()

  step('Dashboard user')
  // Without a user nobody can log in, so on a first install the password is not optional.
  const me = await fetch(`http://127.0.0.1:${port()}/api/auth/me`).then((r) => r.json()).catch(() => null)
  const firstUser = Boolean(me?.detail?.setup_required)
  let user = ''
  if (firstUser || await confirm('Change the dashboard user or password?', false)) {
    console.log(dim('  You will log in to the dashboard with this user name and password.'))
    console.log(dim(`  Press Enter to keep the suggested name [${DEFAULT_USER}], or type your own.`))
    for (let attempt = 0; attempt < 3 && !user; attempt++) {
      const name = userName(await ask('Dashboard user name', { def: DEFAULT_USER }))
      if (!name) { warn('Use only letters, digits and . _ - @ (up to 64 characters)'); continue }
      for (const line of PASSWORD_NOTICE) console.log(yellow(`  ${line}`))
      const password = await ask('Password', { secret: true })
      const problem = passwordProblem(password, await ask('Repeat the password', { secret: true }))
      if (problem) { warn(`${problem}, try again`); continue }
      // The password goes through stdin, never on a command line.
      const set = spawnSync('docker', ['compose', 'exec', '-T', 'backend', 'python', '-m', 'app.cli', 'set-password', name],
        { cwd: ROOT, input: `${password}\n`, stdio: ['pipe', 'inherit', 'inherit'] })
      if (set.status === 0) user = name
      else warn('The password was not saved, try again')
    }
    user ? ok(`Dashboard user '${user}' ready`) : warn('No password set. Run later: och password [user]')
  } else ok('Dashboard user already configured')

  const admin = env.OCH_ADMIN_TOKEN
  const accounts = (await api('GET', '/api/accounts', admin)).body || []

  step('Connecting OpenCode')
  const sync = (await api('POST', '/api/opencode/sync', admin)).body
  if (!sync.ok) { fail(`Could not write the OpenCode config: ${sync.error}`); return 1 }
  if (sync.extra_error) warn(`Windows copy failed: ${sync.extra_error}`)
  const own = path.join(configDir, 'opencode-accounts-manager', 'opencode.json')
  const results = []
  for (const t of clients) {
    // Same side as the server: its own file. Other side: the Windows copy, or the Windows file seen from WSL.
    const file = t === win ? (HOST === 'windows' ? own : `${t.home}\\.config\\opencode-accounts-manager\\opencode.json`)
      : HOST === 'windows' ? wslPath(own) : own
    if (t.config && t.config !== file && !(await confirm(`${t.label} already uses OPENCODE_CONFIG=${t.config}. Replace it?`, false))) {
      results.push([t.label, 'skipped: kept your OPENCODE_CONFIG']); continue
    }
    console.log(dim(`  This sets OCH_API_TOKEN and OPENCODE_CONFIG permanently for your user in ${t.label}.`))
    console.log(dim('  Your opencode.json is not modified. Undo with och uninstall.'))
    if (!(await confirm('Continue?'))) { results.push([t.label, 'skipped']); continue }
    const vars = { OCH_API_TOKEN: env.OCH_API_TOKEN, OPENCODE_CONFIG: file }
    const set = t === win ? VARS.every((v) => setWindowsVar(v, vars[v])) && LEGACY_VARS.every((v) => setWindowsVar(v, '')) : setUnixVars(vars)
    if (!set) { results.push([t.label, red('could not set the variables')]); continue }
    results.push([t.label, verify(t, vars)])
  }

  // The user's own Claude Code (official app and CLI, on their subscription): only with their yes.
  const claudeHere = claudeHomes(HOST).filter((h) => fs.existsSync(h.dir))
  if (claudeHere.length) {
    step('Your own Claude Code')
    const installed = claudeHere.some((h) => pluginState(h.dir) === 'ours')
    let action = installed ? 'refresh' : null
    if (!installed) {
      console.log(`  Found in ${claudeHere.map((h) => h.label).join(' and ')} (desktop app and terminal).`)
      console.log(dim('  OpenCode Harbor can show its sessions in the Office and count the tokens of your subscription in Usage.'))
      console.log(dim('  It adds a hooks-only plugin in ~/.claude/skills/och-office; your settings are not changed and no token'))
      console.log(dim('  is written. Only numbers are sent, never your messages. Undo with: och claude office remove'))
      if (await confirm('Connect your Claude Code to the Office and Usage?')) action = 'install'
    }
    // `och start` asks those who installed before this question existed; answered here, it never asks.
    try { fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true }); fs.writeFileSync(path.join(ROOT, 'data', '.claude-office.json'), `${JSON.stringify({ answer: action ? 'yes' : 'no', at: new Date().toISOString() })}\n`) } catch { /* asked once more by start */ }
    if (action) {
      for (const [where, r] of officePlugin(action, { host: HOST, root: ROOT, version: currentVersion(ROOT) }))
        ['written', 'same'].includes(r) ? ok(`${where}: connected`) : warn(`${where}: ${r}`)
      results.push(['Claude Code', green('connected to the Office') + dim(' (new sessions)')])
    } else results.push(['Claude Code', dim('not connected (och claude office install)')])
  }

  // Asked once: the setting stays unset until answered (Settings > OpenCode changes it later).
  const outside = await api('GET', '/api/settings', admin)
  if (outside.status === 200 && (outside.body?.external_usage ?? null) === null) {
    step('Usage of models outside this app')
    console.log(dim("  Usage can also show what you spend with your own Claude Code (Pro/Max plan) and with OpenCode's own models"))
    console.log(dim('  (Qwen, DeepSeek...), apart from the accounts of this app. Only token counts are kept, never your messages.'))
    const yes = await confirm('Count the usage of models outside this app?')
    if ((await api('PUT', '/api/settings', admin, { external_usage: yes })).status === 200) {
      results.push(['Outside usage', yes ? green('counted in Usage') : dim('not counted (Settings > OpenCode)')])
    }
  }

  step('Summary')
  const url = `http://${env.OCH_DASHBOARD_HOST || 'och.localhost'}:${env.OCH_DASHBOARD_PORT || 8788}`
  console.log(`  Dashboard      ${cyan(url)}`)
  console.log(`  Login          ${user ? `user '${user}' and the password you chose` : 'your dashboard user (reset it with: och password)'}`)
  console.log(`  Proxy          http://127.0.0.1:${port()}/v1`)
  console.log(`  Accounts       ${accounts.length}, models: ${sync.models.join(', ') || 'none'}`)
  results.forEach(([label, text]) => console.log(`  ${label.padEnd(14)} ${text}`))
  if (command.length) console.log(`  Commands       och describe, och help`)
  console.log(`\n  ${bold('Next:')}`)
  console.log(`  1. Open ${cyan(url)} and add your accounts in ${bold('Accounts > Add account')}.`)
  console.log('  2. Close and reopen your terminals and quit OpenCode Desktop completely.')
  console.log(`  3. In OpenCode, pick your models with ${bold('/models')}.`)
  return 0
}

// Asks the OpenCode of that side which models it sees with the new variables.
function verify(t, vars) {
  const reach = `http://127.0.0.1:${port()}/health`
  const unixSide = t.kind !== 'windows'
  const reachable = unixSide ? bash(`curl -fsm5 ${reach} >/dev/null`).ok : powershell(`(Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 ${reach}).StatusCode`).ok
  if (!reachable) return red('cannot reach the server (WSL: enable Docker Desktop WSL integration or mirrored networking)')
  if (!t.cli) return yellow('configured (desktop only, check /models in the app)')
  const r = unixSide
    ? bash(`cd /tmp; OPENCODE_CONFIG='${vars.OPENCODE_CONFIG}' OCH_API_TOKEN='${vars.OCH_API_TOKEN}' timeout 60 '${t.cli}' models </dev/null`)
    : powershell('Set-Location $env:TEMP; opencode models', vars)
  const n = r.out.split('\n').filter((l) => /^(free-accounts|fam-claude|fam-openai)\//.test(l)).length
  return n ? green(`ready, ${n} models visible`) + (t.desktop ? dim(' (desktop: check /models in the app)') : '') : green('configured') + dim(', models appear after you add accounts')
}

main().then((code) => process.exit(code), (e) => { fail(e.message); process.exit(1) })
