/**
 * DEV-040: admin commands in agent jobs, confirmed by the owner from any of
 * their machines.
 *
 * A job has no keyboard, so `sudo` in it used to fail. Once the owner has
 * allowed admin steps on this computer (typing its admin password here, once),
 * a job's `sudo <command>` comes to the companion instead:
 *
 *   job's sudo  ->  this computer's companion  ->  approval request (DEV-032)
 *   owner taps Approve anywhere (DEV-034)      ->  companion runs the command
 *
 * Three things hold throughout. The owner sees the exact command and folder
 * before it runs, and only that command runs. The password stays sealed on
 * this computer (OS keychain, like the machine key) and goes to the real
 * `sudo` only when sudo itself asks for it (its askpass hook), never on the
 * command's input, so neither the agent nor the command is handed it. And an
 * agent cannot answer the request: only the owner's signed-in session can.
 */
const crypto = require('node:crypto')
const path = require('node:path')

const POLL_MS = 3_000
const WAIT_MS = 10 * 60_000
const ACTION_MAX = 160
const DETAIL_MAX = 2_000
const REQUEST_MAX = 64_000
/** The longest socket path the system takes whole: 103 bytes on macOS, 107 on Linux. */
const socketPathMax = platform => (platform === 'darwin' ? 103 : 107)
/** The server keeps a request this much longer than this computer waits, so a last-second yes is still read. */
const ANSWER_MARGIN_S = 60
const LINE_MAX = 1_000_000
/** Piped input kept while the owner has not answered; a job that pipes in more is refused. */
const INPUT_HOLD_MAX = 8_000_000

/** `sudo` arguments an approved step may carry. Anything else is refused, never guessed at. */
function parseSudo(argv) {
  const args = Array.isArray(argv) ? argv.map(String) : []
  let i = 0
  // -n only says "do not prompt", which is how every job already runs.
  while (args[i] === '-n' || args[i] === '--non-interactive') i++
  if (args[i] === '--') i++
  const command = args.slice(i)
  if (!command.length) return { ok: false, reason: 'Say which command to run, for example: sudo systemctl restart nginx' }
  if (command[0].startsWith('-')) return { ok: false, reason: `ScholarCal does not pass the sudo option ${command[0]} on. Run the command as plain "sudo <command>".` }
  if (command.some(part => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(part))) return { ok: false, reason: 'The command contains characters that cannot be shown to the owner, so it was not sent.' }
  return { ok: true, command }
}

/** One argument as a shell would need it typed, so the owner reads the command exactly. */
function quote(part) {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(part) ? part : `'${part.replace(/'/g, `'\\''`)}'`
}

/** What the owner is shown. Null when it does not fit: a command is never shown shortened. */
function describeStep({ command, cwd, machine, input = false, changeable = null }) {
  const line = command.map(quote).join(' ')
  // The command line alone does not say everything when data is piped in, or
  // when the program is a file the job itself could rewrite: the owner is told.
  const detail = `${line}\n\nFolder: ${cwd}`
    + (input ? '\nInput: the job can pipe data into this command.' : '')
    + (changeable ? `\nNote: the job could change this program before it runs: ${changeable}` : '')
  if (detail.length > DETAIL_MAX) return null
  const action = `Run an admin command on ${machine || 'this computer'}`.slice(0, ACTION_MAX)
  return { action, detail }
}

/** The admin password, sealed by the OS keychain; never written in the clear. */
class AdminVault {
  constructor({ fs, profile, safeStorage }) {
    Object.assign(this, { fs, safeStorage })
    this.file = path.join(profile, 'admin.json')
  }
  /** Only a real keychain will do: Linux without one would keep the password readable by any program. */
  get available() {
    try { return Boolean(this.safeStorage?.isEncryptionAvailable()) && this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text' } catch { return false }
  }
  /** Whose yes the saved password answers to: the account that owned this machine when it was typed. */
  get owner() {
    try { const saved = JSON.parse(this.fs.readFileSync(this.file, 'utf8')); return saved.password && typeof saved.owner === 'string' ? saved.owner : null } catch { return null }
  }
  read() {
    try { return this.safeStorage.decryptString(Buffer.from(JSON.parse(this.fs.readFileSync(this.file, 'utf8')).password, 'base64')) } catch { return null }
  }
  write(password, owner) {
    if (!this.available || !owner) return false
    try {
      this.fs.writeFileSync(this.file + '.tmp', JSON.stringify({ owner, password: this.safeStorage.encryptString(password).toString('base64') }), { mode: 0o600 })
      this.fs.renameSync(this.file + '.tmp', this.file)
      return true
    } catch { return false }
  }
  clear() { try { this.fs.rmSync(this.file, { force: true }) } catch {} }
}

class AdminSteps {
  constructor({
    fs = require('node:fs'), net = require('node:net'), spawn = require('node:child_process').spawn,
    vault, membership, origin, fetchImpl = fetch, profile, platform = process.platform, execPath = process.execPath,
    sudoPath = '/usr/bin/sudo', killGraceMs = 1_500, pollMs = POLL_MS, waitMs = WAIT_MS, now = () => Date.now(), onAsk = () => {},
  }) {
    Object.assign(this, { fs, net, spawn, vault, membership, origin, fetchImpl, profile, platform, execPath, sudoPath, killGraceMs, pollMs, waitMs, now, onAsk })
    this.socketPath = path.join(profile, 'admin.sock')
    this.binDir = path.join(profile, 'agent-bin')
    this.askpassPath = path.join(profile, 'admin-askpass')
    this.passes = new Map() // one-run pass -> password, for sudo's own password question
    this.ready = Promise.resolve(false)
    this.jobs = new Map() // token -> { id, children:Set, cancels:Set }
    this.server = null
  }

  /** macOS and Linux. Windows has no sudo to stand in for. */
  get supported() { return this.platform !== 'win32' && this.vault.available }
  /** On only for the account this machine belongs to now; another account, or a removed machine, turns it off. */
  get enabled() {
    const owner = this.membership.enrolled ? this.membership.state.userId : null
    return this.supported && Boolean(owner) && this.vault.owner === owner
  }

  /**
   * Runs the real sudo. -A: when sudo needs the password it asks our helper,
   * which gets it once with this run's pass; a command sudo lets through
   * without a password never causes it to be sent. The command's input is
   * its own. -k: never lean on an earlier sudo.
   */
  async runSudo(password, args, { cwd, onOut = () => {}, onErr = () => {}, track, takeInput } = {}) {
    if (!this.listen() || !(await this.ready)) return { code: 1, started: false, unready: true }
    return new Promise(resolve => {
      const pass = crypto.randomBytes(24).toString('hex')
      this.passes.set(pass, password)
      const done = result => { this.passes.delete(pass); resolve(result) }
      let child
      try {
        child = this.spawn(this.sudoPath, ['-A', '-k', ...args], {
          cwd, stdio: ['pipe', 'pipe', 'pipe'],
          env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LANG: 'C', SUDO_ASKPASS: this.askpassPath, SCHOLARCAL_ADMIN_SOCKET: this.socketPath, SCHOLARCAL_ADMIN_PASS: pass },
        })
      } catch { return done({ code: 1, started: false }) }
      track?.(child)
      child.stdout.on('data', onOut)
      child.stderr.on('data', onErr)
      child.on('error', () => done({ code: 1, started: false }))
      child.on('close', (code, signal) => done({ code: code ?? (signal ? 143 : 1), started: true }))
      child.stdin.on('error', () => {})
      if (takeInput) takeInput(child.stdin)
      else child.stdin.end()
    })
  }

  /** Drops what sudo remembers of the password check, so nothing else can ride on it. */
  forget() {
    try { this.spawn(this.sudoPath, ['-k'], { stdio: 'ignore' }).on('error', () => {}) } catch {}
  }

  /** The owner's one-time step on this computer: the password is checked, then sealed. */
  async setup(password) {
    if (!this.supported) return { ok: false, error: 'This computer has no keychain ScholarCal can use to keep the password safe.' }
    if (!this.membership.enrolled) return { ok: false, error: 'Add this computer to your machines first.' }
    if (typeof password !== 'string' || !password || password.length > 512 || /[\r\n]/.test(password)) return { ok: false, error: 'Type this computer\'s admin password.' }
    const check = await this.runSudo(password, ['-v'])
    this.forget()
    const refuse = error => { if (!this.enabled) this.stop(); return { ok: false, error } }
    if (check.unready) return refuse('ScholarCal could not set up admin steps on this computer. Close this window and try again.')
    if (!check.started) return refuse('This computer has no sudo command, so admin steps cannot be allowed here.')
    if (check.code !== 0) return refuse('That password was not accepted. Check it and try again.')
    if (!this.vault.write(password, this.membership.state.userId)) return refuse('The password could not be saved on this computer.')
    this.start()
    return { ok: true }
  }

  disable() {
    this.vault.clear()
    for (const token of [...this.jobs.keys()]) this.endJob(token)
    this.stop()
  }

  /** The socket the stand-in `sudo` and sudo's password helper talk to. */
  listen() {
    if (this.server) return true
    // A socket path past what the system allows would be cut short without a word: refuse it instead.
    if (Buffer.byteLength(this.socketPath) > socketPathMax(this.platform)) return false
    try {
      const q = value => `'${String(value).replace(/'/g, `'\\''`)}'`
      this.fs.writeFileSync(this.askpassPath, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${q(this.execPath)} ${q(path.join(__dirname, 'admin-askpass.js'))}\n`, { mode: 0o700 })
      this.fs.chmodSync(this.askpassPath, 0o700)
      this.fs.rmSync(this.socketPath, { force: true })
      const server = this.net.createServer(socket => this.serve(socket))
      this.server = server
      // Resolves true once listening, false when the socket could not be opened (then a later try starts fresh).
      this.ready = new Promise(resolve => {
        server.on('error', () => { if (this.server === server) this.server = null; resolve(false) })
        server.listen(this.socketPath, () => { try { this.fs.chmodSync(this.socketPath, 0o600) } catch {} resolve(true) })
      })
      return true
    } catch { this.server = null; return false }
  }

  /** The stand-in `sudo` jobs find first on their PATH. */
  start() {
    if (!this.enabled || !this.listen()) return
    try {
      this.fs.mkdirSync(this.binDir, { recursive: true, mode: 0o700 })
      const shim = path.join(this.binDir, 'sudo')
      const q = value => `'${String(value).replace(/'/g, `'\\''`)}'`
      this.fs.writeFileSync(shim, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${q(this.execPath)} ${q(path.join(__dirname, 'admin-shim.js'))} "$@"\n`, { mode: 0o700 })
      this.fs.chmodSync(shim, 0o700)
    } catch {}
  }

  stop() {
    try { this.server?.close() } catch {}
    this.server = null
    this.passes.clear()
    try { this.fs.rmSync(this.socketPath, { force: true }) } catch {}
    try { this.fs.rmSync(this.askpassPath, { force: true }) } catch {}
    try { this.fs.rmSync(path.join(this.binDir, 'sudo'), { force: true }) } catch {}
  }

  /** What a job is started with so its `sudo` reaches here. Empty when admin steps are off. */
  jobEnv(jobId) {
    if (!this.enabled || !this.server || !this.fs.existsSync(path.join(this.binDir, 'sudo'))) return null
    const token = crypto.randomBytes(24).toString('hex')
    this.jobs.set(token, { id: jobId, children: new Set(), cancels: new Set() })
    return { token, binDir: this.binDir, env: { SCHOLARCAL_ADMIN_SOCKET: this.socketPath, SCHOLARCAL_ADMIN_TOKEN: token, SCHOLARCAL_REAL_SUDO: this.sudoPath } }
  }

  /** The job is over (finished, stopped or out of time): nothing of it keeps running as admin. */
  endJob(token) {
    const job = this.jobs.get(token)
    if (!job) return
    this.jobs.delete(token)
    for (const cancel of job.cancels) cancel()
    const password = job.children.size ? this.vault.read() : null
    for (const child of job.children) {
      // Asked the ordinary way first; where the computer does not let its user
      // signal a root command, it is ended through sudo itself.
      try { child.kill('SIGTERM') } catch {}
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null && password && child.pid) void this.runSudo(password, ['kill', '-TERM', String(child.pid)])
      }, this.killGraceMs)
      timer.unref?.()
    }
  }

  serve(socket) {
    let text = ''
    let request = null
    let over = false
    const send = message => { try { socket.write(JSON.stringify(message) + '\n') } catch {} }
    const finish = (code, message) => { over = true; if (message) send({ err: Buffer.from(message + '\n').toString('base64') }); send({ exit: code }); socket.end() }
    // What the job pipes into its sudo: held until the owner has said yes, then the command's input.
    const input = {
      held: [], bytes: 0, ended: false, sink: null,
      take(chunk) {
        if (this.sink) { if (!this.sink.write(chunk)) { socket.pause(); this.sink.once('drain', () => socket.resume()) } return }
        this.held.push(chunk)
        this.bytes += chunk.length
        // Never stop listening to the job's sudo while waiting: its going away must always be heard.
        if (this.bytes > INPUT_HOLD_MAX) { this.held = []; finish(1, 'sudo: too much was piped into this command to hold while the owner decides. Write it to a file and give the command the file.') }
      },
      end() { this.ended = true; this.sink?.end() },
      attach(sink) {
        this.sink = sink
        for (const chunk of this.held.splice(0)) sink.write(chunk)
        if (this.ended) sink.end()
      },
    }
    const line = raw => {
      let message = null
      try { message = JSON.parse(raw) } catch {}
      if (request) {
        if (typeof message?.in === 'string') input.take(Buffer.from(message.in, 'base64'))
        else if (message?.inEnd) input.end()
        return
      }
      request = message || {}
      if (typeof request.pass === 'string') {
        // sudo's own password question for one approved run. The pass works once.
        const password = this.passes.get(request.pass)
        this.passes.delete(request.pass)
        if (typeof password === 'string') send({ password: Buffer.from(password).toString('base64') })
        over = true
        return socket.end()
      }
      void this.handle(request, send, socket, input).then(result => finish(result.code, result.message), () => finish(1, 'sudo: ScholarCal could not run this admin command.'))
    }
    socket.setEncoding('utf8')
    socket.on('error', () => {})
    socket.on('close', () => input.end())
    socket.on('data', chunk => {
      if (over) return
      text += chunk
      let end
      while (!over && (end = text.indexOf('\n')) >= 0) {
        const raw = text.slice(0, end)
        text = text.slice(end + 1)
        if (!request && raw.length > REQUEST_MAX) return finish(1, 'sudo: that command is too long for ScholarCal to show the owner.')
        line(raw)
      }
      if (text.length > (request ? LINE_MAX : REQUEST_MAX)) { text = ''; finish(1, request ? 'sudo: ScholarCal could not read the input piped into this command.' : 'sudo: that command is too long for ScholarCal to show the owner.') }
    })
  }

  /** The program's own file, when the job's account could rewrite it between the owner's yes and the run. */
  changeable(command, cwd) {
    if (!command[0].includes('/')) return null // found by sudo in the system's own folders
    const file = path.resolve(cwd, command[0])
    for (const target of [file, path.dirname(file)]) {
      try { this.fs.accessSync(target, this.fs.constants.W_OK); return file } catch {}
    }
    return null
  }

  async handle(request, send, socket, input) {
    const job = typeof request?.token === 'string' ? this.jobs.get(request.token) : null
    // Only a job this companion started may ask; the token dies with the job.
    if (!job) return { code: 1, message: 'sudo: this is not a running ScholarCal job.' }
    const parsed = parseSudo(request.argv)
    if (!parsed.ok) return { code: 1, message: `sudo: ${parsed.reason}` }
    const cwd = typeof request.cwd === 'string' && path.isAbsolute(request.cwd) ? request.cwd : '/'
    const piped = request.input === true
    const step = describeStep({ command: parsed.command, cwd, machine: this.membership.name, input: piped, changeable: this.changeable(parsed.command, cwd) })
    if (!step) return { code: 1, message: 'sudo: that command is too long to show the owner in full, so it was not sent. Put it in a script and run the script.' }
    const password = this.enabled ? this.vault.read() : null
    if (!password) return { code: 1, message: 'sudo: admin steps are not allowed on this computer. The owner turns them on from the ScholarCal robot menu.' }

    const answer = await this.ask(step, job, socket)
    if (answer !== 'approved') {
      return { code: 1, message: answer === 'declined' ? 'sudo: the owner declined this admin command.' : answer === 'stopped' ? 'sudo: the job ended before the owner answered.' : answer === 'unreachable' ? 'sudo: ScholarCal could not be reached to ask the owner.' : 'sudo: the owner did not answer in time.' }
    }
    if (!this.jobs.has(request.token)) return { code: 1, message: 'sudo: the job ended before the owner answered.' }
    // The job's own sudo is gone (stopped or timed out): its command does not run later.
    if (socket?.destroyed || socket?.writableEnded) return { code: 1, message: 'sudo: this command was stopped before the owner answered.' }
    const result = await this.runSudo(password, ['--', ...parsed.command], {
      cwd,
      onOut: chunk => send({ out: Buffer.from(chunk).toString('base64') }),
      onErr: chunk => send({ err: Buffer.from(chunk).toString('base64') }),
      track: child => { job.children.add(child); child.on('close', () => job.children.delete(child)) },
      takeInput: piped ? stdin => input.attach(stdin) : undefined,
    })
    return result.started ? { code: result.code } : { code: 1, message: 'sudo: the command could not be started.' }
  }

  api(pathname, init = {}) {
    return this.fetchImpl(this.origin + pathname, { ...init, headers: { Authorization: `Bearer ${this.membership.mcpKey}`, 'Content-Type': 'application/json', 'X-ScholarCal-Conversation': 'admin-step' } })
  }

  /** Asks the owner and waits. Resolves approved | declined | expired | stopped | unreachable. */
  async ask(step, job, socket) {
    if (!this.membership.mcpKey) return 'unreachable'
    // Stopping is heard from the first moment, also while the request is still on its way out.
    let stopped = false
    let wake = () => {}
    const cancel = () => { stopped = true; wake() }
    job.cancels.add(cancel)
    socket?.on('close', cancel) // the job's own sudo went away
    try {
      let made
      try {
        // The request stops counting when this computer stops waiting for it.
        const res = await this.api('/api/public/v1/approvals', { method: 'POST', body: JSON.stringify({ ...step, request_id: crypto.randomUUID(), expires_in_seconds: Math.max(60, Math.ceil(this.waitMs / 1000) + ANSWER_MARGIN_S) }) })
        made = res.ok ? (await res.json()).approval : null
      } catch { made = null }
      if (!made?.id) return stopped ? 'stopped' : 'unreachable'
      // Nothing will run for this request any more: take it off the owner's list.
      // Returns how the request stood at that moment, so a yes given just before is not lost.
      const withdraw = async () => {
        try { const res = await this.api(`/api/public/v1/approvals?id=${encodeURIComponent(made.id)}`, { method: 'DELETE' }); return res.ok ? (await res.json()).approval : null } catch { return null }
      }
      const covers = seen => seen?.id === made.id && seen.action === step.action && seen.detail === step.detail
      // What the owner will read must be exactly what this computer will run.
      if (made.action !== step.action || made.detail !== step.detail) { void withdraw(); return 'unreachable' }
      if (stopped) { void withdraw(); return 'stopped' }
      this.onAsk(made)
      const until = this.now() + this.waitMs
      while (!stopped && this.now() < until) {
        await new Promise(resolve => { wake = resolve; const timer = setTimeout(resolve, this.pollMs); timer.unref?.() })
        if (stopped) break
        let seen = null
        try {
          const res = await this.api(`/api/public/v1/approvals?id=${encodeURIComponent(made.id)}`)
          seen = res.ok ? (await res.json()).approval : null
        } catch { continue }
        if (!seen || seen.status === 'pending') continue
        // The answer counts only for the very text this computer asked about.
        if (seen.status === 'approved') return covers(seen) ? 'approved' : 'declined'
        return seen.status === 'declined' ? 'declined' : 'expired'
      }
      if (stopped) { void withdraw(); return 'stopped' }
      // Out of time. Taking the request back also tells us if the owner said yes at the last second.
      const last = await withdraw()
      if (stopped) return 'stopped'
      return last?.status === 'approved' && covers(last) ? 'approved' : last?.status === 'declined' ? 'declined' : 'expired'
    } finally { job.cancels.delete(cancel); socket?.off('close', cancel) }
  }
}

module.exports = { AdminSteps, AdminVault, describeStep, parseSudo }
