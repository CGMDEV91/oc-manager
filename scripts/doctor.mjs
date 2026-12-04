// Dependency checks shared by the installer (stops early) and `oc-manager describe`.
// Only what runs on this computer: Python and the app's libraries live inside the Docker images.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const HOST = process.platform === 'win32' ? 'windows' : /microsoft/i.test(os.release()) ? 'wsl' : process.platform === 'darwin' ? 'mac' : 'linux'
const tty = process.stdout.isTTY
const color = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : s)
const bold = color(1), dim = color(2), red = color(31), green = color(32), yellow = color(33), cyan = color(36)

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 30_000 })
  return { ok: r.status === 0, out: `${r.stdout || ''}`.replace(/\r|\0/g, '').trim() }
}
const version = (text) => text.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? ''

const HELP = {
  node: { windows: 'winget install OpenJS.NodeJS.LTS', mac: 'brew install node', default: 'https://nodejs.org (or: nvm install --lts)' },
  docker: {
    windows: 'winget install Docker.DockerDesktop', mac: 'brew install --cask docker',
    wsl: 'Install Docker Desktop on Windows, then Settings > Resources > WSL integration > enable this distribution',
    default: 'https://docs.docker.com/engine/install/',
  },
  daemon: { windows: 'Open Docker Desktop and wait for "Engine running"', mac: 'Open Docker Desktop and wait until it is running',
    wsl: 'Open Docker Desktop on Windows and check Settings > Resources > WSL integration', default: 'sudo systemctl start docker, and add your user to the docker group' },
  compose: { default: 'https://docs.docker.com/compose/install/' },
  git: { windows: 'winget install Git.Git', mac: 'brew install git', default: 'sudo apt install git' },
  opencode: { default: 'https://opencode.ai/docs' },
}
const how = (id) => HELP[id][HOST] ?? HELP[id].default

function findOpenCode() {
  const found = []
  const cli = HOST === 'windows' ? run('cmd', ['/c', 'opencode --version'])
    : run('bash', ['-c', 'PATH="$HOME/.opencode/bin:$HOME/.local/bin:$PATH"; c=$(command -v opencode); case "$c" in ""|/mnt/*) exit 1;; esac; "$c" --version'])
  if (cli.ok) found.push(`terminal ${version(cli.out)}`)
  if (HOST === 'windows' || HOST === 'wsl') {
    const win = run(HOST === 'wsl' ? 'powershell.exe' : 'powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `if ((Get-Command opencode -ErrorAction SilentlyContinue) -or ('@opencode-aidesktop','OpenCode','ai.opencode.desktop' | Where-Object { Test-Path (Join-Path $env:LOCALAPPDATA "Programs\\$_") })) { 'yes' }`])
    if (win.out.includes('yes')) found.push('Windows')
  } else if (HOST === 'mac' && fs.existsSync('/Applications/OpenCode.app')) found.push('desktop')
  return found.join(', ')
}

const portFree = (port) => new Promise((resolve) => {
  const server = net.createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)))
  server.listen(port, '127.0.0.1')
})

/** [{ name, status: 'ok' | 'warn' | 'missing', detail, fix }]. `missing` blocks the installation. */
export async function checks({ ports = [], running = false } = {}) {
  const list = []
  const add = (name, status, detail, fix) => list.push({ name, status, detail, fix })
  const major = Number(process.versions.node.split('.')[0])
  add('Node.js 18+', major >= 18 ? 'ok' : 'missing', process.versions.node, how('node'))
  const docker = run('docker', ['--version'])
  add('Docker', docker.ok ? 'ok' : 'missing', docker.ok ? version(docker.out) : 'not found', how('docker'))
  const compose = run('docker', ['compose', 'version'])
  add('Docker Compose v2', compose.ok ? 'ok' : 'missing', compose.ok ? version(compose.out) : 'not found', how('compose'))
  const daemon = docker.ok && run('docker', ['info', '--format', '{{.ServerVersion}}']).ok
  add('Docker engine', daemon ? 'ok' : 'missing', daemon ? 'running' : 'not reachable', how('daemon'))
  const opencode = findOpenCode()
  add('OpenCode', opencode ? 'ok' : 'warn', opencode || 'not found: needed to use the models', how('opencode'))
  const git = run('git', ['--version'])
  add('Git', git.ok ? 'ok' : 'warn', git.ok ? version(git.out) : 'not found: needed for oc-manager update', how('git'))
  if (!running) {
    for (const port of ports) {
      const free = await portFree(Number(port))
      add(`Port ${port}`, free ? 'ok' : 'missing', free ? 'free' : 'used by another program', 'Stop that program, or change FAM_PORT / FAM_DASHBOARD_PORT in .env')
    }
  }
  return list
}

export function printChecks(list) {
  const icon = { ok: green('✔'), warn: yellow('!'), missing: red('✘') }
  for (const c of list) console.log(`  ${icon[c.status]} ${c.name.padEnd(20)} ${c.status === 'ok' ? dim(c.detail) : c.detail}`)
}

/** A box with what to install, for everything missing (red) or recommended (yellow). Returns true if nothing blocks. */
export function printFixes(list) {
  const box = (items, paint, title) => {
    if (!items.length) return
    console.log(`\n  ${paint(`╭─ ${bold(title)}`)}`)
    for (const c of items) console.log(`  ${paint('│')} ${bold(c.name)}\n  ${paint('│')}   ${cyan(c.fix)}`)
    console.log(`  ${paint('╰─')}`)
  }
  const missing = list.filter((c) => c.status === 'missing')
  box(missing, red, 'Install or fix these before running the installer')
  box(list.filter((c) => c.status === 'warn'), yellow, 'Recommended')
  return missing.length === 0
}

