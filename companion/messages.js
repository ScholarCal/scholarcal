/**
 * DEV-027..031: this computer's side of messages between the owner's
 * machines. It checks in every few seconds, starts an agent on each message
 * addressed to this computer and reports the answer, and sends the owner's
 * own messages from the "Message an agent" window.
 */
const crypto = require('node:crypto')
const path = require('node:path')

const SYNC_MS = 15_000
const RESTARTED = 'ScholarCal was restarted on this computer before the job finished. Send it again.'

/**
 * What this computer has accepted and what it still owes the server, kept on
 * disk so neither a dropped check-in nor a restart loses a job or its answer.
 * `accepted` are message ids a job was started for; `answers` are finished
 * answers the server has not confirmed yet.
 */
class MessageJournal {
  constructor({ fs = null, profile = null } = {}) {
    this.fs = fs
    this.file = fs && profile ? path.join(profile, 'agent-inbox.json') : null
    this.data = { accepted: {}, answers: {} }
    try { if (this.file) this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) } } catch {}
  }
  /** Written beside the file and moved into place, so a power cut never leaves half a journal. */
  save() {
    if (!this.file) return true
    try {
      const tmp = this.file + '.tmp'
      const fd = this.fs.openSync(tmp, 'w', 0o600)
      try { this.fs.writeSync(fd, JSON.stringify(this.data)); this.fs.fsyncSync(fd) } finally { this.fs.closeSync(fd) }
      this.fs.renameSync(tmp, this.file)
      return true
    } catch { return false }
  }
  accepted(id) { return Boolean(this.data.accepted[id]) }
  accept(id) { this.data.accepted[id] = Date.now(); return this.save() }
  owes(id) { return Boolean(this.data.answers[id]) }
  owe(id, answer) { this.data.answers[id] = answer; this.save() }
  pending() { return Object.entries(this.data.answers) }
  settle(id) { delete this.data.answers[id]; delete this.data.accepted[id]; this.save() }
}

class MachineMessages {
  constructor({ membership, runner, notify = () => {}, askOwner = () => {}, settleAsked = () => {}, confirm = async () => true, setIntervalFn = setInterval, onChange = () => {}, journal = new MessageJournal() }) {
    Object.assign(this, { membership, runner, notify, askOwner, settleAsked, confirm, setIntervalFn, onChange, journal })
    this.state = { devices: [], recent: [], error: null, busy: false }
    this.started = new Set() // message ids this process is working on
    this.seenAnswers = null
    this.toldApprovals = null // approval ids this computer already said are waiting
    this.timer = null
    this.syncing = null
  }

  start() {
    if (this.timer) return
    void this.sync()
    this.timer = this.setIntervalFn(() => void this.sync(), SYNC_MS)
    this.timer?.unref?.()
  }
  stop() { clearInterval(this.timer); this.timer = null }

  async post(pathname, payload) {
    const res = await this.membership.signedPost(pathname, payload).catch(() => null)
    if (!res) return { ok: false, error: 'ScholarCal could not be reached. Check the internet connection.' }
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      // Only a removed machine forgets its key. An expired message is also a 410 and must not.
      if (body?.code === 'DEVICE_REMOVED') await this.membership.handleRefusal?.(res)
      return { ok: false, status: res.status, code: body?.code, error: body?.error || 'ScholarCal refused this.' }
    }
    return { ok: true, body }
  }

  /** Sends every finished answer the server has not confirmed. Kept until it says yes or says it never will. */
  async flush() {
    for (const [id, answer] of this.journal.pending()) {
      const sent = await this.post('/api/devices/messages/answer', { id, reply: answer.reply, failed: answer.failed })
      if (sent.ok || [400, 404, 409, 410].includes(sent.status)) this.journal.settle(id)
    }
  }

  sync() {
    if (!this.membership.enrolled) return Promise.resolve()
    // One check-in at a time: a second would collect nothing new anyway.
    return this.syncing ??= this.doSync().finally(() => { this.syncing = null })
  }

  async doSync() {
    await this.flush()
    const result = await this.post('/api/devices/messages/sync', {})
    if (!result.ok) { this.state = { ...this.state, error: result.error }; this.onChange(); return }
    const { devices = [], inbox = [], recent = [], approvals = [] } = result.body
    this.announceApprovals(approvals)
    const me = devices.find(d => d.this_device)?.id
    // Tell the owner when an agent on another machine answered them.
    const answered = new Set(recent.filter(m => m.from?.device_id === me && ['answered', 'failed'].includes(m.status)).map(m => m.id))
    if (this.seenAnswers) {
      for (const message of recent) {
        if (answered.has(message.id) && !this.seenAnswers.has(message.id) && message.to?.device_id !== me) {
          this.notify({ title: `${message.to.name} ${message.status === 'failed' ? 'could not finish' : 'answered'}`, body: message.reply || '' })
        }
      }
    }
    this.seenAnswers = answered
    this.state = { devices, recent, error: null, busy: this.runner.busy }
    this.onChange()
    // The inbox is every message handed to this computer that has no answer
    // yet, so a check-in whose response was lost loses nothing.
    const seen = new Set()
    let owed = false
    for (const message of inbox) {
      if (seen.has(message.id) || this.started.has(message.id) || this.journal.owes(message.id)) continue
      seen.add(message.id)
      // Accepted by an earlier run of ScholarCal that never finished it: never run twice.
      if (this.journal.accepted(message.id)) { this.journal.owe(message.id, { reply: RESTARTED, failed: true }); owed = true; continue }
      void this.work(message)
    }
    if (owed) await this.flush()
  }

  /**
   * DEV-039: says once, on this computer, that an agent is waiting for the
   * owner's answer. The answer itself is given in the signed-in ScholarCal
   * app; this computer's key can never give it.
   */
  announceApprovals(approvals) {
    const waiting = (Array.isArray(approvals) ? approvals : []).filter(a => a && typeof a.id === 'string' && typeof a.action === 'string')
    const ids = new Set(waiting.map(a => a.id))
    // A request still waiting when ScholarCal starts is said again: it stays until answered.
    const told = this.toldApprovals || new Set()
    for (const approval of waiting) {
      if (told.has(approval.id)) continue
      this.askOwner({ id: approval.id, title: `${typeof approval.requested_by === 'string' ? approval.requested_by : 'One of your agents'} asks to go ahead`, body: approval.action })
    }
    this.toldApprovals = ids
    this.settleAsked(ids)
  }

  /** DEV-031: start the agent at once; nothing on this computer asks first unless the owner turned that on. */
  async work(message) {
    if (this.started.has(message.id)) return
    this.started.add(message.id)
    let result
    // No record that it started means it could run twice after a restart, so it does not start.
    if (!this.journal.accept(message.id)) result = { ok: false, text: 'This computer could not save its record of the job, so it was not started. Check the disk has free space, then send it again.' }
    else if (!(await this.confirm(message))) result = { ok: false, text: 'Declined on this computer.' }
    else {
      this.notify({ title: `Job from ${message.from?.name || 'your other computer'} started`, body: message.body })
      this.onChange()
      result = await this.runner.run(message)
    }
    // Kept on disk and sent again on every check-in until the server has it.
    this.journal.owe(message.id, { reply: result.text, failed: !result.ok })
    await this.flush()
    await this.sync()
  }

  /** The owner's message from this computer's window. */
  async send({ to, body, runtime, threadId, model }) {
    const result = await this.post('/api/devices/messages', {
      to, body, message_id: crypto.randomUUID(),
      ...(runtime ? { runtime } : {}), ...(threadId ? { thread_id: threadId } : {}),
      ...(model === undefined ? {} : { model }),
    })
    if (result.ok) await this.sync()
    return result.ok ? { ok: true } : { ok: false, error: result.error }
  }
}

module.exports = { MachineMessages, MessageJournal, SYNC_MS }
