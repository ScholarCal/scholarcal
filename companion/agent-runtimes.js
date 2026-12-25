const os = require('node:os')
const path = require('node:path')
const { findCommandIn, searchPath, withSearchPath } = require('./agent-connect')
const { MODEL_ID, discoverCliModels } = require('./model-discovery')
const { modelRefusal } = require('./model-refusal')

/**
 * DEV-031: the agents a message can start on this computer. One adapter per
 * runtime behind the same small interface ({ id, label, find(), command() ,
 * read() }); adding a runtime is adding an entry to RUNTIMES.
 *
 * Decided by the owner (2026-11-21): a message from one of their own verified
 * machines starts at once, with no confirmation and with internet access. So
 * both agents run in their no-prompt modes. The message text travels on
 * stdin, never on the command line. A contact's contract gets the restricted
 * launch path even after acceptance, with no admin grant or tool bypass.
 */

// No time limit by default: a job runs until it finishes or is stopped (Ethan, Dec 20).
// Callers may still pass a positive timeoutMs (tests do).
const JOB_TIMEOUT_MS = 0
const REPLY_MAX = 4_000
const SESSION = /^[0-9a-f-]{8,64}$/i

/**
 * DEV-038: every job is a chat the owner can open and read on the computer
 * that ran it. Each adapter names the link its own desktop app opens a saved
 * chat with; the id only ever comes from this computer's own record.
 */
const claudeCode = {
  id: 'claude-code',
  label: 'Claude Code',
  app: 'Claude',
  bin: 'claude',
  npmPackage: '@anthropic-ai/claude-code',
  npmEntries: ['cli-wrapper.cjs', 'cli.js'],
  command({ session, newSession, model, contract }) {
    const known = session && SESSION.test(session)
    // A new chat gets its id up front, so it can be opened while the job is still running.
    return {
      args: ['-p', '--output-format', 'json', ...(contract
        ? ['--restricted', '--strict-mcp-config', '--permission-mode', 'dontAsk']
        : ['--dangerously-skip-permissions']), ...(model ? ['--model', model] : []), ...(known ? ['--resume', session] : ['--session-id', newSession])],
      session: known ? session : newSession,
    }
  },
  read({ stdout, code }) {
    try {
      const out = JSON.parse(stdout.trim().split('\n').pop())
      const text = String(out.result ?? '')
      const ok = !out.is_error && code === 0
      const error = ok ? '' : [text, ...(Array.isArray(out.errors) ? out.errors : [])].filter(Boolean).join('\n')
      const used = Object.keys(out.modelUsage ?? {}).filter(id => MODEL_ID.test(id))
      const answeredBy = typeof out.model === 'string' && MODEL_ID.test(out.model) ? out.model : (used.length === 1 ? used[0] : undefined)
      return { ok, text: text || error, error, answeredBy, session: typeof out.session_id === 'string' ? out.session_id : null }
    } catch { return { ok: false, text: stdout.trim() } }
  },
  chatUrl: session => `claude://resume?session=${session}`,
}

/** Codex prints one JSON event per line; the chat's id and the last answer are read from them. */
function codexEvents(stdout) {
  let session = null, text = '', error = '', failed = false, attemptedWork = false
  for (const line of String(stdout).split('\n')) {
    if (!line.startsWith('{')) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event?.type === 'thread.started' && typeof event.thread_id === 'string') session = event.thread_id
    if (event?.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') text = event.item.text
    if (event?.type?.startsWith?.('item.') && ['command_execution', 'file_change', 'mcp_tool_call'].includes(event.item?.type)) attemptedWork = true
    // A turn Codex refused (a usage limit, a sign-in that ran out) says why here, not on stderr.
    if (event?.type === 'turn.failed') {
      failed = true
      if (typeof event.error?.message === 'string') error = event.error.message
    } else if (event?.type === 'error' && typeof event.message === 'string' && !failed) {
      error = event.message
    }
  }
  return { session, text, error, failed, attemptedWork }
}

const codex = {
  id: 'codex',
  label: 'Codex',
  app: 'Codex',
  bin: 'codex',
  npmPackage: '@openai/codex',
  npmEntries: ['bin/codex.js'],
  command({ session, tmpFile, model, contract }) {
    const known = session && SESSION.test(session)
    return {
      args: ['exec', '--json', '--skip-git-repo-check', ...(contract
        ? ['--ignore-user-config', '--sandbox', 'read-only', '--disable', 'shell_tool']
        : ['--dangerously-bypass-approvals-and-sandbox']), '--output-last-message', tmpFile, ...(model ? ['-m', model] : []), ...(known ? ['resume', session] : []), '-'],
      outFile: tmpFile,
    }
  },
  read({ stdout, code, fileText }) {
    const events = codexEvents(stdout)
    const ok = code === 0 && !events.failed
    return { ok, text: (fileText || (ok ? '' : events.error) || events.text || '').trim(),
      session: events.session, error: events.error, attemptedWork: events.attemptedWork }
  },
  /** The chat's id is known as soon as the run prints it, long before the job ends. */
  sessionIn: stdout => codexEvents(stdout).session,
  chatUrl: session => `codex://threads/${session}`,
}

/**
 * What the agent is given. The owner's own words come first because both apps
 * title a chat with the start of its first message.
 */
function jobPrompt(message) {
  return `${String(message.body).trim()}\n\n(Sent from the owner's computer "${message.from?.name || 'another machine'}" through ScholarCal.)\n`
}

const RUNTIMES = [claudeCode, codex]

/** GUI apps start with a short PATH; add the usual places agents and node live. */
function agentPath({ env = process.env, platform = process.platform, home = os.homedir(), binDir }) {
  const extra = platform === 'win32'
    ? [path.join(env.APPDATA || '', 'npm'), path.join(home, '.local', 'bin')]
    : ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local', 'bin'), path.join(home, '.volta', 'bin'), path.join(home, '.bun', 'bin'), path.join(home, '.npm-global', 'bin')]
  return [binDir, ...searchPath(env, platform).split(path.delimiter), ...extra].filter(Boolean).filter((dir, i, all) => all.indexOf(dir) === i).join(path.delimiter)
}

function truncate(text) {
  const clean = String(text || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
  return clean.length > REPLY_MAX ? clean.slice(0, REPLY_MAX - 40).trimEnd() + '\n\n[Answer shortened by ScholarCal]' : clean
}

class AgentRunner {
  constructor({ fs = require('node:fs'), spawn = require('node:child_process').spawn, newId = () => require('node:crypto').randomUUID(), profile, env = process.env, platform = process.platform, home = os.homedir(), runtimes = RUNTIMES, chatRuntimes = null, admin = null, timeoutMs = JOB_TIMEOUT_MS, now = () => Date.now(), kill = (pid, signal) => process.kill(pid, signal), graceMs = 5_000 }) {
    Object.assign(this, { fs, spawn, newId, admin, profile, env, platform, home, runtimes, chatRuntimes, timeoutMs, now, kill, graceMs })
    this.find = findCommandIn({ fs, env, platform, home })
    this.sessionsFile = path.join(profile, 'agent-threads.json')
    this.chatsFile = path.join(profile, 'agent-chats.json')
    this.logFile = path.join(profile, 'agent-jobs.log')
    this.running = new Map() // message id -> child or abortable chat request
  }

  available() { return this.runtimes.filter(r => this.find(r.bin)).map(r => r.id) }
  get busy() { return this.running.size > 0 }

  sessions() { try { return JSON.parse(this.fs.readFileSync(this.sessionsFile, 'utf8')) } catch { return {} } }
  remember(threadId, runtime, session) {
    const all = this.sessions()
    all[threadId] = { runtime, session, at: this.now() }
    // A contract can reopen long after other chats have displaced it.
    const entries = Object.entries(all)
    const kept = Object.fromEntries([
      ...entries.filter(([id]) => id.startsWith('contract-')),
      ...entries.filter(([id]) => !id.startsWith('contract-')).sort((a, b) => b[1].at - a[1].at).slice(0, 200),
    ])
    try { this.fs.writeFileSync(this.sessionsFile, JSON.stringify(kept)) } catch {}
  }
  chats() { try { return JSON.parse(this.fs.readFileSync(this.chatsFile, 'utf8')) } catch { return {} } }
  /**
   * DEV-038: which chat a job ran in. Kept per job, apart from the record a
   * follow-up continues from, so a later job in the same conversation (with
   * another agent, say) never changes where an earlier job's chat opens.
   */
  recordChat(message, runtime, session) {
    if (typeof session !== 'string' || !SESSION.test(session)) return
    this.remember(message.thread_id, runtime, session)
    const all = this.chats()
    all[message.id] = { runtime, session, at: this.now() }
    const kept = Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 500))
    try { this.fs.writeFileSync(this.chatsFile, JSON.stringify(kept)) } catch {}
  }
  /** The saved chat a job ran in on this computer, or null. */
  chat(messageId) {
    const kept = this.chats()[messageId]
    const runtime = this.runtimes.find(r => r.id === kept?.runtime)
    if (!runtime?.chatUrl || typeof kept.session !== 'string' || !SESSION.test(kept.session)) return null
    return { runtime: runtime.id, app: runtime.app, url: runtime.chatUrl(kept.session) }
  }
  forgetChat(message) {
    this.forget(message.thread_id)
    const all = this.chats()
    if (!(message.id in all)) return
    delete all[message.id]
    try { this.fs.writeFileSync(this.chatsFile, JSON.stringify(all)) } catch {}
  }
  forget(threadId) {
    const all = this.sessions()
    if (!(threadId in all)) return
    delete all[threadId]
    try { this.fs.writeFileSync(this.sessionsFile, JSON.stringify(all)) } catch {}
  }
  log(entry) {
    try { this.fs.appendFileSync(this.logFile, JSON.stringify({ at: new Date(this.now()).toISOString(), ...entry }) + '\n') } catch {}
  }

  /**
   * Ends a job and everything it started. An agent runs builds and scripts as
   * its own child processes, so stopping only the agent would leave them going.
   */
  terminate(child) {
    if (child?.abort) return child.abort()
    if (!child?.pid) return
    try {
      if (this.platform === 'win32') this.spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {})
      else {
        this.kill(-child.pid, 'SIGTERM') // the job's whole process group
        // Anything that ignores the polite signal is ended for certain a moment later.
        setTimeout(() => { try { this.kill(-child.pid, 'SIGKILL') } catch {} }, this.graceMs).unref?.()
      }
    } catch { try { child.kill() } catch {} }
  }

  /** One-click stop: ends every job this computer is running. */
  stopAll() { for (const child of this.running.values()) this.terminate(child) }

  launchCommand(bin, runtime, model) {
    if (this.platform !== 'win32' || !/\.(cmd|bat)$/i.test(bin)) return { bin, prefix: [], shell: false }

    // npm exposes a batch shim on Windows. Run the package entry point directly
    // so the model and paths remain individual argv elements.
    const isFile = file => {
      try { return this.fs.statSync(file).isFile() } catch { return false }
    }
    const dir = path.dirname(bin)
    const adjacentExe = path.join(dir, runtime.bin + '.exe')
    if (isFile(adjacentExe)) return { bin: adjacentExe, prefix: [], shell: false }

    const modules = path.basename(dir) === '.bin' ? path.dirname(dir) : path.join(dir, 'node_modules')
    const adjacentNode = path.join(dir, 'node.exe')
    const node = isFile(adjacentNode) ? adjacentNode : this.find('node')
    if (node && /\.exe$/i.test(node) && runtime.npmPackage) {
      const entry = runtime.npmEntries.map(file => path.join(modules, runtime.npmPackage, file)).find(isFile)
      if (entry) return { bin: node, prefix: [entry], shell: false }
    }
    const native = agentPath(this).split(path.delimiter).map(dir => path.join(dir, runtime.bin + '.exe')).find(isFile)
    if (native) return { bin: native, prefix: [], shell: false }

    // Preserve custom launchers for jobs that use the configured default.
    return model ? null : { bin, prefix: [], shell: true }
  }

  /** Runs the message with its agent and resolves { ok, text }. Never throws. */
  run(message) {
    const model = message.model ?? null
    if (model !== null && (typeof model !== 'string' || !MODEL_ID.test(model))) {
      return Promise.resolve({ ok: false, text: 'This message has an invalid model ID.' })
    }
    if (this.chatRuntimes?.handles(message.runtime)) {
      return this.chatRuntimes.runJob(message, { running: this.running, timeoutMs: this.timeoutMs, log: entry => this.log(entry), truncate })
    }
    const previous = this.sessions()[message.thread_id]
    const wanted = message.runtime || previous?.runtime
    const runtime = this.runtimes.find(r => r.id === wanted && this.find(r.bin)) || (message.runtime ? null : this.runtimes.find(r => this.find(r.bin)))
    if (!runtime) {
      const label = this.runtimes.find(r => r.id === message.runtime)?.label
      return Promise.resolve({ ok: false, text: label ? `${label} is not installed on this computer.` : 'No agent is installed on this computer. Install Claude Code or Codex, then send the message again.' })
    }
    return this.runCli(message, runtime, previous, model, this.timeoutMs > 0 ? this.now() + this.timeoutMs : Infinity)
  }

  async runCli(message, runtime, previous, model, deadline) {
    const { refusal, attemptedWork, answeredBy: _answeredBy, ...result } = await this.runCliAttempt(message, runtime, previous, model, deadline)
    if (!refusal) return result

    const report = discoverCliModels(runtime.id, this)
    const rejected = model ?? refusal.model ?? report?.default_model
    const alternatives = (report?.models ?? []).filter(id => id !== rejected && id !== refusal.model)
    const listAvailable = models => models.length ? `Available models: ${models.join(', ')}.` : 'No alternative models were discovered.'
    const reason = rejected ? `Model "${rejected}" was refused.` : 'The default model was refused.'
    const replacement = model === null && !attemptedWork && alternatives[0]
    if (!replacement || this.now() >= deadline) {
      return { ...result, text: truncate(`${reason} ${listAvailable(alternatives)}\n\n${refusal.text}`) }
    }

    const retry = await this.runCliAttempt(message, runtime, previous, replacement, deadline)
    if (message.kind === 'contract') return { ok: retry.ok, runtime: runtime.id, text: retry.text }
    const outcome = retry.ok ? `Answered by ${retry.answeredBy ?? replacement}.` : `The retry with ${replacement} failed.`
    const available = retry.refusal ? ' ' + listAvailable(alternatives.slice(1)) : ''
    return { ok: retry.ok, runtime: runtime.id, text: truncate(`${reason} ${outcome}${available}\n\n${refusal.text}\n\n${retry.text}`) }
  }

  runCliAttempt(message, runtime, previous, model, deadline) {
    const runtimeBin = this.find(runtime.bin)
    if (!runtimeBin) return { ok: false, text: `${runtime.label} is not installed on this computer.` }
    const launch = this.launchCommand(runtimeBin, runtime, model)
    if (!launch) {
      return Promise.resolve({ ok: false, text: `Could not pass a model to the Windows launcher for ${runtime.label}. Install its native executable or official npm package.` })
    }
    const timeoutText = `Stopped after ${Math.round(this.timeoutMs / 60_000)} minutes, the time limit for a job.`
    if (deadline <= this.now()) return { ok: false, text: timeoutText, runtime: runtime.id }
    const { bin, prefix, shell } = launch
    const tmpFile = path.join(this.profile, `agent-reply-${message.id}.txt`)
    const contract = message.kind === 'contract'
    if (contract && (!path.isAbsolute(message.contractCwd || '') || shell)) {
      return { ok: false, text: 'Contract requires an isolated folder and a direct CLI launcher.' }
    }
    const { args, outFile, session } = runtime.command({ contract, session: previous?.runtime === runtime.id ? previous.session : null, newSession: this.newId(), tmpFile, model })
    // A contact's brief must never be attributed to a trusted owner device.
    const prompt = contract ? message.body : jobPrompt(message)
    if (session) this.recordChat(message, runtime.id, session)
    let noted = Boolean(session)
    // DEV-040: while admin steps are allowed here, the job's `sudo` goes to the companion.
    const grant = contract ? null : this.admin?.jobEnv(message.id) || null
    this.log({ event: 'start', id: message.id, runtime: runtime.id, from: message.from?.name })
    return new Promise(resolve => {
      let stdout = '', stderr = '', done = false
      let child
      const finish = result => {
        if (done) return
        done = true
        clearTimeout(timer)
        this.running.delete(message.id)
        if (grant) this.admin.endJob(grant.token)
        try { if (outFile) this.fs.rmSync(outFile, { force: true }) } catch {}
        this.log({ event: 'end', id: message.id, ok: result.ok })
        resolve({ ok: result.ok, text: contract ? String(result.text || '').slice(0, 32_000) : truncate(result.text) || (result.ok ? 'Done.' : 'The agent stopped without an answer.'),
          runtime: runtime.id, refusal: result.refusal, attemptedWork: result.attemptedWork, answeredBy: result.answeredBy })
      }
      const timer = this.timeoutMs > 0 ? setTimeout(() => {
        this.terminate(child)
        finish({ ok: false, text: timeoutText })
      }, Math.max(0, deadline - this.now())) : undefined
      try {
        child = this.spawn(shell ? `"${bin}"` : bin, shell ? args.map(a => (/\s/.test(a) ? `"${a}"` : a)) : [...prefix, ...args], {
          cwd: contract ? message.contractCwd : this.home, shell, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
          // Its own process group, so Stop and the time limit reach what the agent started.
          detached: this.platform !== 'win32',
          env: withSearchPath({ ...this.env, ...(grant?.env || {}) }, this.platform,
            [grant?.binDir, agentPath({ env: this.env, platform: this.platform, home: this.home, binDir: path.dirname(runtimeBin) })].filter(Boolean).join(path.delimiter)),
        })
      } catch (error) {
        if (!previous) this.forgetChat(message)
        return finish({ ok: false, text: `Could not start ${runtime.label}: ${error.message}` })
      }
      this.running.set(message.id, child)
      child.stdout.on('data', chunk => {
        if (done) return
        if (stdout.length < 2_000_000) stdout += chunk
        // Noted as it arrives, so a job that is stopped or runs out of time still has its chat.
        const found = !noted && runtime.sessionIn?.(stdout)
        if (found) { noted = true; this.recordChat(message, runtime.id, found) }
      })
      child.stderr.on('data', chunk => { if (stderr.length < 20_000) stderr += chunk })
      child.on('error', error => finish({ ok: false, text: `Could not start ${runtime.label}: ${error.message}` }))
      child.on('close', (code, signal) => {
        if (done) return
        if (signal) return finish({ ok: false, text: 'The job was stopped on this computer.' })
        let fileText = ''
        try { if (outFile) fileText = this.fs.readFileSync(outFile, 'utf8') } catch {}
        const result = runtime.read({ stdout, code, fileText })
        if (result.session) this.recordChat(message, runtime.id, result.session)
        // A new chat that never got going leaves nothing to open or continue.
        else if (!result.ok && !previous) this.forgetChat(message)
        if (!result.ok) {
          result.refusal = modelRefusal(result.error, stderr)
          if (!result.text) result.text = `${runtime.label} ended with an error.\n${stderr.trim().slice(-600)}`
        }
        finish(result)
      })
      child.stdin.on('error', () => {})
      child.stdin.end(prompt)
    })
  }
}

module.exports = { AgentRunner, JOB_TIMEOUT_MS, RUNTIMES, agentPath, jobPrompt }
