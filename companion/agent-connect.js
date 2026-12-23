const os = require('node:os')
const path = require('node:path')

/**
 * DEV-025/026: put the ScholarCal connection into the agents on this
 * computer, with no key to paste. One target per agent app (open/closed: a
 * new app is a new entry in AGENT_TARGETS). A target only ever writes or
 * replaces an entry the companion wrote itself; an entry the owner set up by
 * hand (for example with an API key) is left alone.
 */

const ENTRY = 'scholarcal'
const MARKER = 'Added by the ScholarCal companion'

/** The stdio command for apps that start MCP servers as a process. */
function stdioEntry({ execPath = process.execPath, port, script = path.join(__dirname, 'mcp-stdio.js') }) {
  return { command: execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1', SCHOLARCAL_MCP_PORT: String(port) } }
}

const ours = entry => Boolean(entry) && (
  String(entry.url || '').startsWith('http://127.0.0.1:') ||
  (Array.isArray(entry.args) && entry.args.some(arg => String(arg).endsWith('mcp-stdio.js'))))

class ClaudeDesktopTarget {
  constructor({ fs, home = os.homedir(), platform = process.platform, env = process.env }) {
    this.id = 'claude-desktop'
    this.label = 'Claude desktop app'
    this.fs = fs
    const dir = platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Claude')
      : platform === 'win32' ? path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude')
        : path.join(home, '.config', 'Claude')
    this.dir = dir
    this.file = path.join(dir, 'claude_desktop_config.json')
  }
  detect() { try { return this.fs.statSync(this.dir).isDirectory() } catch { return false } }
  read() {
    try { return JSON.parse(this.fs.readFileSync(this.file, 'utf8')) } catch (error) { return error?.code === 'ENOENT' ? {} : null }
  }
  connect({ port, execPath }) {
    const config = this.read()
    if (!config) return 'unreadable'
    const existing = config.mcpServers?.[ENTRY]
    if (existing && !ours(existing)) return 'kept'
    const entry = stdioEntry({ port, execPath })
    if (existing && JSON.stringify(existing) === JSON.stringify(entry)) return 'connected'
    config.mcpServers = { ...(config.mcpServers || {}), [ENTRY]: entry }
    this.fs.writeFileSync(this.file, JSON.stringify(config, null, 2) + '\n')
    return 'added'
  }
  disconnect() {
    const config = this.read()
    if (!config || !ours(config.mcpServers?.[ENTRY])) return
    delete config.mcpServers[ENTRY]
    this.fs.writeFileSync(this.file, JSON.stringify(config, null, 2) + '\n')
  }
}

/** Codex keeps MCP servers in ~/.codex/config.toml under [mcp_servers.<name>]. */
class CodexTarget {
  constructor({ fs, home = os.homedir(), env = process.env }) {
    this.id = 'codex'
    this.label = 'Codex'
    this.fs = fs
    this.dir = env.CODEX_HOME || path.join(home, '.codex')
    this.file = path.join(this.dir, 'config.toml')
  }
  detect() { try { return this.fs.statSync(this.dir).isDirectory() } catch { return false } }
  section(text) {
    const lines = text.split('\n')
    const start = lines.findIndex(line => /^\s*\[mcp_servers\.scholarcal\]\s*$/.test(line))
    if (start < 0) return null
    let end = start + 1
    while (end < lines.length && !/^\s*\[/.test(lines[end])) end++
    // Include our marker comment just above the table.
    const from = start > 0 && lines[start - 1].includes(MARKER) ? start - 1 : start
    return { lines, from, end, ours: lines.slice(from, end).join('\n').includes(MARKER) }
  }
  block({ port, execPath }) {
    const entry = stdioEntry({ port, execPath })
    const q = value => JSON.stringify(value)
    return [`# ${MARKER}`, '[mcp_servers.scholarcal]', `command = ${q(entry.command)}`, `args = [${entry.args.map(q).join(', ')}]`,
      `env = { ELECTRON_RUN_AS_NODE = "1", SCHOLARCAL_MCP_PORT = ${q(entry.env.SCHOLARCAL_MCP_PORT)} }`, '']
  }
  connect(options) {
    let text = ''
    try { text = this.fs.readFileSync(this.file, 'utf8') } catch (error) { if (error?.code !== 'ENOENT') return 'unreadable' }
    const found = this.section(text)
    if (found && !found.ours) return 'kept'
    const block = this.block(options)
    let next
    if (found) {
      const lines = [...found.lines]
      lines.splice(found.from, found.end - found.from, ...block)
      next = lines.join('\n')
    } else next = (text && !text.endsWith('\n') ? text + '\n\n' : text ? text + '\n' : '') + block.join('\n')
    if (next === text) return 'connected'
    this.fs.writeFileSync(this.file, next)
    return found ? 'connected' : 'added'
  }
  disconnect() {
    let text = ''
    try { text = this.fs.readFileSync(this.file, 'utf8') } catch { return }
    const found = this.section(text)
    if (!found?.ours) return
    const lines = [...found.lines]
    lines.splice(found.from, found.end - found.from)
    this.fs.writeFileSync(this.file, lines.join('\n'))
  }
}

/** Claude Code: user-scope MCP servers, added with its own command so its config file is never edited under it. */
class ClaudeCodeTarget {
  constructor({ execFile, findCommand }) {
    this.id = 'claude-code'
    this.label = 'Claude Code'
    this.execFile = execFile
    this.findCommand = findCommand
  }
  get bin() { return this.findCommand('claude') }
  detect() { return Boolean(this.bin) }
  run(args) {
    return new Promise(resolve => this.execFile(this.bin, args, { timeout: 15_000 }, (error, stdout) => resolve({ ok: !error, out: String(stdout || '') })))
  }
  async connect({ url }) {
    const current = await this.run(['mcp', 'get', ENTRY])
    if (current.ok) {
      if (!current.out.includes('127.0.0.1:')) return 'kept'
      if (current.out.includes(url)) return 'connected'
      await this.run(['mcp', 'remove', ENTRY, '--scope', 'user'])
    }
    const added = await this.run(['mcp', 'add', '--scope', 'user', '--transport', 'http', ENTRY, url])
    return added.ok ? 'added' : 'failed'
  }
  async disconnect() {
    const current = await this.run(['mcp', 'get', ENTRY])
    if (current.ok && current.out.includes('127.0.0.1:')) await this.run(['mcp', 'remove', ENTRY, '--scope', 'user'])
  }
}

/**
 * The names the search path goes by in an environment. Windows ignores case and
 * usually says `Path`, but a plain copy of process.env does not. Sorted, because
 * Node keeps the first of several spellings when it starts a program.
 */
function searchPathKeys(env, platform) {
  return platform === 'win32' ? Object.keys(env).filter(key => key.toUpperCase() === 'PATH').sort() : ['PATH']
}

function searchPath(env, platform) { return String(env[searchPathKeys(env, platform)[0]] || '') }

/** A copy of an environment with one search path, under one name. */
function withSearchPath(env, platform, value) {
  const copy = { ...env }
  for (const key of searchPathKeys(env, platform)) delete copy[key]
  return { ...copy, PATH: value }
}

function findCommandIn({ fs, env = process.env, platform = process.platform, home = os.homedir() }) {
  const dirs = searchPath(env, platform).split(path.delimiter)
  if (platform === 'win32') dirs.push(path.join(env.APPDATA || '', 'npm'), path.join(home, '.local', 'bin'))
  else dirs.push('/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), path.join(home, '.npm-global', 'bin'), path.join(home, '.bun', 'bin'))
  const exts = platform === 'win32' ? ['.cmd', '.exe'] : ['']
  return name => {
    for (const dir of dirs) for (const ext of exts) {
      const file = path.join(dir || '', name + ext)
      try { if (dir && fs.statSync(file).isFile()) return file } catch {}
    }
    return null
  }
}

const AGENT_TARGETS = [
  deps => new ClaudeCodeTarget({ execFile: deps.execFile, findCommand: findCommandIn(deps) }),
  deps => new CodexTarget(deps),
  deps => new ClaudeDesktopTarget(deps),
]

class AgentConnector {
  constructor(deps) {
    this.targets = (deps.targets || AGENT_TARGETS).map(make => make(deps))
  }
  /** Connect every agent app found on this computer; returns what happened to each. */
  async connectAll({ url, port, execPath }) {
    const results = []
    for (const target of this.targets) {
      if (!target.detect()) continue
      let outcome
      try { outcome = await target.connect({ url, port, execPath }) } catch { outcome = 'failed' }
      results.push({ id: target.id, label: target.label, outcome })
    }
    return results
  }
  async disconnectAll() {
    for (const target of this.targets) { try { if (target.detect()) await target.disconnect() } catch {} }
  }
}

/** Plain words for the "Connect agents" result dialog. */
function describeResults(results) {
  if (!results.length) return 'No agent apps were found on this computer. Claude Code, Codex and the Claude desktop app are connected automatically once installed.'
  const word = { added: 'connected', connected: 'already connected', kept: 'kept its own ScholarCal setup', failed: 'could not be connected', unreadable: 'has a settings file ScholarCal could not read' }
  const lines = results.map(r => `${r.label}: ${word[r.outcome] || r.outcome}`)
  const restart = results.some(r => r.outcome === 'added' && r.id !== 'claude-code') ? '\n\nQuit and reopen those apps once so they pick it up.' : ''
  return lines.join('\n') + restart
}

module.exports = { AGENT_TARGETS, AgentConnector, ClaudeCodeTarget, ClaudeDesktopTarget, CodexTarget, MARKER, describeResults, findCommandIn, searchPath, withSearchPath, stdioEntry }
