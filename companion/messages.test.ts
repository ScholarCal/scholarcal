import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { memoryDeviceRegistry } from '@/lib/devices/memoryDeviceStores'
import { signedRequestParts } from '@/lib/devices/registry'
import { writeFixtureAgent } from './test-agent-launches'

const load = createRequire(import.meta.url)
const { DeviceMembership, DeviceVault } = load('./device.js')
const { AgentRunner } = load('./agent-runtimes.js')
const { MachineMessages, MessageJournal } = load('./messages.js')

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from('sealed:' + Buffer.from(value).toString('base64')),
  decryptString: (value: Buffer) => Buffer.from(String(value).slice(7), 'base64').toString(),
}

/** Answers like the /api/devices routes, on the real registry and messenger. */
function server(env: any = memoryDeviceRegistry()) {
  const fetchImpl = async (url: string, init: RequestInit) => {
    const request = new Request(url, init)
    const raw = await request.text()
    const parts = signedRequestParts(request, raw)
    const body = raw ? JSON.parse(raw) : {}
    const now = new Date()
    const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status })
    const path = new URL(url).pathname
    if (path === '/api/devices') {
      const r = await env.registry.enroll({ code: body.code, publicKey: body.public_key, name: body.name, platform: body.platform, runtimes: body.runtimes }, parts, now)
      return r.ok ? json(201, { device: { id: r.value.device.id, name: r.value.device.name } }) : json(r.status, { error: r.message, code: r.error })
    }
    const auth = await env.registry.authenticate(parts, now)
    if (!auth.ok) return json(auth.status, { error: auth.message, code: auth.error })
    const device = auth.value
    if (path === '/api/devices/mcp-key') return json(200, await env.registry.issueMcpKey(device))
    if (path === '/api/devices/heartbeat') return json(200, { device: { id: device.id, name: device.name } })
    if (path === '/api/devices/messages') {
      const r = await env.messenger.send({ userId: device.user_id, device }, { to: body.to, body: body.body, messageId: body.message_id, threadId: body.thread_id, runtime: body.runtime }, now)
      return r.ok ? json(201, { message: r.value.message }) : json(r.status, { error: r.message, code: r.error })
    }
    if (path === '/api/devices/messages/sync') {
      const inbox = await env.messenger.collect(device, now)
      return json(200, { devices: await env.registry.list(device.user_id, now, device.mcp_api_key_id), inbox, recent: await env.messenger.recent(device, now) })
    }
    const r = await env.messenger.answer(device, body.id, { reply: body.reply, failed: body.failed }, now)
    return r.ok ? json(200, { message: r.value }) : json(r.status, { error: r.message, code: r.error })
  }
  return { env, fetchImpl }
}

/** A stand-in agent command: a shell script that reads the message on stdin. */
function fakeAgents(scripts: Record<string, string>) {
  const bin = mkdtempSync(join(tmpdir(), 'scholarcal-agents-'))
  for (const [name, script] of Object.entries(scripts)) {
    writeFixtureAgent(join(bin, name), script)
  }
  return bin
}

async function machine(fetchImpl: any, env: any, name: string, bin: string, extra: Record<string, unknown> = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'scholarcal-msg-'))
  const membership = new DeviceMembership({ vault: new DeviceVault({ fs, profile, safeStorage }), origin: 'https://scholarcal.com', fetchImpl, detectRuntimes: async () => ['claude-code'], platform: 'darwin' })
  const { code } = await env.registry.mintEnrollmentCode('owner-1', new Date())
  membership.offerCode(code, 'owner-1')
  await membership.enroll(name)
  membership.stop()
  const home = mkdtempSync(join(tmpdir(), 'scholarcal-home-'))
  const fixtureFs = {
    ...fs,
    statSync(file: string) {
      // The runner searches usual install directories even when PATH is limited.
      if (file !== join(bin, 'claude') && file !== join(bin, 'codex')) throw new Error('Only fixture agents are visible')
      return fs.statSync(file)
    },
  }
  const runner = new AgentRunner({ fs: fixtureFs, profile, env: { PATH: `${bin}:/usr/bin:/bin` }, platform: 'linux', home, ...extra })
  const notes: Array<{ title: string; body: string }> = []
  const messages = new MachineMessages({ membership, runner, journal: new MessageJournal({ fs, profile }), notify: (n: any) => notes.push(n), ...extra })
  return { membership, runner, messages, notes, profile, home }
}

const CLAUDE = `prompt=$(cat)
echo "$@" > "$HOME_LOG"
printf '%s' "$prompt" > "$PROMPT_LOG"
echo '{"type":"result","is_error":false,"result":"Removed 3 old builds.","session_id":"aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"}'`

describe('messages between machines, end to end (DEV-027..031)', () => {
  it('TC-DEV-031-01: a message from the Mac starts Claude Code on the other machine at once and the answer comes back', async () => {
    const { env, fetchImpl } = server()
    const logs = mkdtempSync(join(tmpdir(), 'scholarcal-logs-'))
    const bin = fakeAgents({ claude: CLAUDE.replace('$HOME_LOG', join(logs, 'args')).replace('$PROMPT_LOG', join(logs, 'prompt')) })
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const legion = await machine(fetchImpl, env, 'Legion', bin)
    await mac.messages.sync()
    const legionId = mac.messages.state.devices.find((d: any) => d.name === 'Legion').id
    expect(await mac.messages.send({ to: legionId, body: 'Remove the old builds; rm -rf "$HOME"' })).toEqual({ ok: true })
    await legion.messages.sync()
    await vi.waitFor(() => expect(env.messages[0].status).toBe('answered'))
    expect(env.messages[0].reply).toBe('Removed 3 old builds.')
    // No confirmation flags, and the message text never reaches the command line.
    const args = readFileSync(join(logs, 'args'), 'utf8')
    expect(args).toContain('-p --output-format json --dangerously-skip-permissions')
    expect(args).not.toContain('Remove')
    expect(readFileSync(join(logs, 'prompt'), 'utf8')).toContain('(Sent from the owner\'s computer "MacBook Air" through ScholarCal.)')
    expect(readFileSync(join(logs, 'prompt'), 'utf8')).toContain('Remove the old builds; rm -rf "$HOME"')
    expect(legion.notes[0].title).toBe('Job from MacBook Air started')
    // The Mac hears about the answer on its next check-in.
    await mac.messages.sync()
    await mac.messages.sync()
    expect(mac.messages.state.recent[0]).toMatchObject({ status: 'answered', reply: 'Removed 3 old builds.' })
    // Every job is logged on the computer that ran it.
    expect(readFileSync(join(legion.profile, 'agent-jobs.log'), 'utf8')).toMatch(/"event":"start".*"runtime":"claude-code"[\s\S]*"event":"end".*"ok":true/)
    // A follow-up in the same thread resumes the same Claude session.
    await mac.messages.send({ to: legionId, body: 'And the logs?', threadId: env.messages[0].thread_id })
    await legion.messages.sync()
    await vi.waitFor(() => expect(env.messages[1].status).toBe('answered'))
    expect(readFileSync(join(logs, 'args'), 'utf8')).toContain('--resume aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
  })

  it('TC-DEV-038-01: a Claude Code job is a new saved chat that starts with the owner\'s words and can be opened in the Claude app', async () => {
    const { env, fetchImpl } = server()
    const logs = mkdtempSync(join(tmpdir(), 'scholarcal-logs-'))
    // Like the real command, it answers with the session id it was given.
    const claude = `prompt=$(cat)
echo "$@" >> "${join(logs, 'args')}"
printf '%s' "$prompt" > "${join(logs, 'prompt')}"
id=""; while [ $# -gt 0 ]; do case "$1" in --session-id|--resume) id="$2";; esac; shift; done
echo '{"type":"result","is_error":false,"result":"Done.","session_id":"'"$id"'"}'`
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const legion = await machine(fetchImpl, env, 'Legion', fakeAgents({ claude }), { newId: () => '11111111-2222-4333-8444-555555555555' })
    await mac.messages.sync()
    await mac.messages.send({ to: 'Legion', body: 'Tidy the downloads folder' })
    await legion.messages.sync()
    await vi.waitFor(() => expect(env.messages[0].status).toBe('answered'))
    // The chat's title is the start of its first message, so the owner's words lead.
    expect(readFileSync(join(logs, 'prompt'), 'utf8')).toMatch(/^Tidy the downloads folder\n\n\(Sent from the owner's computer "MacBook Air" through ScholarCal\.\)/)
    expect(readFileSync(join(logs, 'args'), 'utf8')).toContain('--session-id 11111111-2222-4333-8444-555555555555')
    expect(readFileSync(join(logs, 'args'), 'utf8')).not.toContain('--no-session-persistence')
    const thread = env.messages[0].thread_id
    expect(legion.runner.chat(env.messages[0].id)).toEqual({ runtime: 'claude-code', app: 'Claude', url: 'claude://resume?session=11111111-2222-4333-8444-555555555555' })
    // The chat lives on the computer that ran the job, nowhere else.
    expect(mac.runner.chat(env.messages[0].id)).toBeNull()
    // A follow-up continues that chat rather than opening a second one.
    await mac.messages.send({ to: 'Legion', body: 'And the desktop?', threadId: thread })
    await legion.messages.sync()
    await vi.waitFor(() => expect(env.messages[1].status).toBe('answered'))
    expect(readFileSync(join(logs, 'args'), 'utf8').trim().split('\n')[1]).toContain('--resume 11111111-2222-4333-8444-555555555555')
    expect(legion.runner.chat(env.messages[1].id)?.url).toBe('claude://resume?session=11111111-2222-4333-8444-555555555555')
  })

  it('TC-DEV-038-02: a Codex job is a saved chat too: its id is read from the run, follow-ups continue it, and it opens in the Codex app', async () => {
    const { env, fetchImpl } = server()
    const logs = mkdtempSync(join(tmpdir(), 'scholarcal-logs-'))
    const codex = `cat > /dev/null
echo "$@" >> "${join(logs, 'args')}"
echo '{"type":"thread.started","thread_id":"0199a213-81c0-7800-8aa1-bbab2a035a53"}'
echo '{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"Tests pass."}}'
echo '{"type":"turn.completed"}'`
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const pc = await machine(fetchImpl, env, 'Windows PC', fakeAgents({ codex }))
    await mac.messages.sync()
    await mac.messages.send({ to: 'Windows PC', body: 'Run the tests', runtime: 'codex' })
    await pc.messages.sync()
    await vi.waitFor(() => expect(env.messages[0].status).toBe('answered'))
    // The answer is the agent's last message, never the raw event lines.
    expect(env.messages[0].reply).toBe('Tests pass.')
    const first = readFileSync(join(logs, 'args'), 'utf8').trim()
    expect(first).toContain('exec --json --skip-git-repo-check')
    expect(first).not.toContain('--ephemeral')
    expect(first).not.toContain('resume')
    const thread = env.messages[0].thread_id
    expect(pc.runner.chat(env.messages[0].id)).toEqual({ runtime: 'codex', app: 'Codex', url: 'codex://threads/0199a213-81c0-7800-8aa1-bbab2a035a53' })
    await mac.messages.send({ to: 'Windows PC', body: 'Again', threadId: thread })
    await pc.messages.sync()
    await vi.waitFor(() => expect(env.messages[1].status).toBe('answered'))
    expect(readFileSync(join(logs, 'args'), 'utf8').trim().split('\n')[1]).toMatch(/resume 0199a213-81c0-7800-8aa1-bbab2a035a53 -$/)
  })

  it('TC-DEV-038-03: a job that never got going leaves no chat, and a tampered record never becomes a link', async () => {
    const { env, fetchImpl } = server()
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const legion = await machine(fetchImpl, env, 'Legion', fakeAgents({ claude: 'cat > /dev/null\necho "not signed in" >&2\nexit 1' }))
    await mac.messages.sync()
    await mac.messages.send({ to: 'Legion', body: 'Go' })
    await legion.messages.sync()
    await vi.waitFor(() => expect(env.messages[0].status).toBe('failed'))
    expect(legion.runner.chat(env.messages[0].id)).toBeNull()
    writeFileSync(join(legion.profile, 'agent-chats.json'), JSON.stringify({ t1: { runtime: 'codex', session: 'x/../../evil?open=1', at: 1 }, t2: { runtime: 'nope', session: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', at: 1 } }))
    expect(legion.runner.chat('t1')).toBeNull()
    expect(legion.runner.chat('t2')).toBeNull()
    expect(legion.runner.chat('missing')).toBeNull()
  })

  it('TC-DEV-038-04: each job keeps its own chat; a stopped Codex job still has one; a refused Codex turn says why', async () => {
    const { env, fetchImpl } = server()
    const claude = `cat > /dev/null
id=""; while [ $# -gt 0 ]; do case "$1" in --session-id|--resume) id="$2";; esac; shift; done
echo '{"type":"result","is_error":false,"result":"Done.","session_id":"'"$id"'"}'`
    // Codex: "wait" hangs after naming its chat, "limit" is refused, anything else answers.
    const codex = `prompt=$(cat)
echo '{"type":"thread.started","thread_id":"0199a213-81c0-7800-8aa1-bbab2a035a53"}'
case "$prompt" in
  wait*) sleep 30;;
  limit*) echo '{"type":"item.completed","item":{"type":"agent_message","text":"Looking..."}}'; echo '{"type":"turn.failed","error":{"message":"Your account has reached its usage limit."}}'; exit 1;;
  *) echo '{"type":"item.completed","item":{"type":"agent_message","text":"Ok."}}';;
esac`
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const pc = await machine(fetchImpl, env, 'Windows PC', fakeAgents({ claude, codex }), { newId: () => '11111111-2222-4333-8444-555555555555' })
    await mac.messages.sync()
    await mac.messages.send({ to: 'Windows PC', body: 'First', runtime: 'claude-code' })
    await pc.messages.sync()
    await vi.waitFor(() => expect(env.messages[0].status).toBe('answered'))
    // The same conversation, continued with the other agent.
    await mac.messages.send({ to: 'Windows PC', body: 'Second', runtime: 'codex', threadId: env.messages[0].thread_id })
    await pc.messages.sync()
    await vi.waitFor(() => expect(env.messages[1].status).toBe('answered'))
    expect(pc.runner.chat(env.messages[0].id)?.url).toBe('claude://resume?session=11111111-2222-4333-8444-555555555555')
    expect(pc.runner.chat(env.messages[1].id)?.url).toBe('codex://threads/0199a213-81c0-7800-8aa1-bbab2a035a53')
    // Stopped part-way: the chat Codex already named is still there to read.
    await mac.messages.send({ to: 'Windows PC', body: 'wait here', runtime: 'codex' })
    await pc.messages.sync()
    await vi.waitFor(() => expect(pc.runner.chat(env.messages[2].id)?.app).toBe('Codex'))
    pc.runner.stopAll()
    await vi.waitFor(() => expect(env.messages[2].status).toBe('failed'))
    expect(env.messages[2].reply).toBe('The job was stopped on this computer.')
    expect(pc.runner.chat(env.messages[2].id)?.url).toBe('codex://threads/0199a213-81c0-7800-8aa1-bbab2a035a53')
    // Refused: the owner reads Codex's reason, not a progress note.
    await mac.messages.send({ to: 'Windows PC', body: 'limit', runtime: 'codex' })
    await pc.messages.sync()
    await vi.waitFor(() => expect(env.messages[3].status).toBe('failed'))
    expect(env.messages[3].reply).toBe('Your account has reached its usage limit.')
  })

  it('TC-DEV-038-05: the real companion wiring runs a job with the window closed, lists its chat and opens only its own link', async () => {
    const { AgentMachine } = load('./agents.js')
    const { env, fetchImpl } = server()
    const profile = mkdtempSync(join(tmpdir(), 'scholarcal-machine-'))
    const handlers: Record<string, (...args: any[]) => any> = {}
    const opened: string[] = []
    const electron = {
      safeStorage, ipcMain: { handle: (name: string, fn: any) => { handlers[name] = fn } },
      Notification: { isSupported: () => false }, shell: { openExternal: async (url: string) => { opened.push(url) } },
    }
    const machineHere = new AgentMachine({ electron, fs, profile, origin: 'https://scholarcal.com', fetchImpl })
    const { code } = await env.registry.mintEnrollmentCode('owner-1', new Date())
    machineHere.membership.offerCode(code, 'owner-1')
    await machineHere.membership.enroll('Legion')
    machineHere.membership.stop()
    const sessions = join(profile, 'agent-chats.json')
    writeFileSync(sessions, JSON.stringify({ job: { runtime: 'codex', session: '0199a213-81c0-7800-8aa1-bbab2a035a53', at: Date.now() } }))
    // A check-in with no window open must get through: this is what starts jobs.
    await machineHere.messages.doSync()
    expect(machineHere.messages.state.error).toBeNull()
    expect(machineHere.messageState().chats).toEqual({})
    machineHere.messages.state = { ...machineHere.messages.state, recent: [{ id: 'job', thread_id: 't' }, { id: 'other', thread_id: 't' }] }
    expect(machineHere.messageState().chats).toEqual({ job: 'Codex' })
    expect(await machineHere.openChat('job')).toEqual({ ok: true })
    expect(opened).toEqual(['codex://threads/0199a213-81c0-7800-8aa1-bbab2a035a53'])
    expect(await machineHere.openChat('other')).toMatchObject({ ok: false })
    expect(await machineHere.openChat({ url: 'https://example.com' })).toMatchObject({ ok: false })
    // Nothing but the local window may ask.
    expect(await handlers['agent-messages:open-chat']({ sender: {} }, 'job')).toMatchObject({ ok: false })
    expect(opened).toHaveLength(1)
  })

  it('TC-DEV-039-CMP-01: a computer says once that an agent is waiting for the owner, again after a restart, and never answers', async () => {
    const { env, fetchImpl } = server()
    const waiting: any[] = []
    const withApprovals = async (url: string, init: RequestInit) => {
      const res = await fetchImpl(url, init)
      if (!url.endsWith('/messages/sync')) return res
      return new Response(JSON.stringify({ ...(await res.json()), approvals: waiting }), { status: res.status })
    }
    const asked: any[] = []
    const mac = await machine(withApprovals, env, 'MacBook Air', fakeAgents({}), { askOwner: (note: any) => asked.push(note) })
    await mac.messages.sync()
    expect(asked).toEqual([])
    waiting.push({ id: 'ap-1', action: 'Install the printer driver as admin', requested_by: 'Legion' })
    await mac.messages.sync()
    await mac.messages.sync()
    expect(asked).toEqual([{ id: 'ap-1', title: 'Legion asks to go ahead', body: 'Install the printer driver as admin' }])
    // Answered elsewhere, then a new one: only the new one is said.
    waiting.splice(0, 1, { id: 'ap-2', action: 'Restart the web server' }, { nonsense: true })
    await mac.messages.sync()
    expect(asked.map(a => a.id)).toEqual(['ap-1', 'ap-2'])
    expect(asked[1].title).toBe('One of your agents asks to go ahead')
    // Still waiting when ScholarCal starts again: said again, so it is not lost.
    const { MachineMessages: Fresh } = load('./messages.js')
    const restarted = new Fresh({ membership: mac.membership, runner: mac.runner, askOwner: (note: any) => asked.push(note) })
    await restarted.sync()
    expect(asked.map(a => a.id)).toEqual(['ap-1', 'ap-2', 'ap-2'])
    // The companion has no way to answer: it only ever posts to the messaging routes.
    expect(readFileSync(new URL('./messages.js', import.meta.url), 'utf8')).not.toContain('/api/approvals')
    expect(readFileSync(new URL('./agents.js', import.meta.url), 'utf8')).not.toContain('/api/approvals')
  })

  it('TC-DEV-039-CMP-02: the notification opens ScholarCal on a click, goes away once answered, and is not shown to a different signed-in account', async () => {
    const { AgentMachine } = load('./agents.js')
    const { env, fetchImpl } = server()
    const shown: any[] = []
    class Notification {
      static isSupported() { return true }
      handlers: Record<string, () => void> = {}
      closed = false
      constructor(public options: any) {}
      once(name: string, fn: () => void) { this.handlers[name] = fn }
      show() { shown.push(this) }
      close() { this.closed = true; this.handlers.close?.() }
    }
    let opened = 0
    let account: string | undefined = 'owner-1'
    const electron = { safeStorage, ipcMain: { handle() {} }, Notification, shell: {} }
    const here = new AgentMachine({ electron, fs, profile: mkdtempSync(join(tmpdir(), 'scholarcal-machine-')), origin: 'https://scholarcal.com', fetchImpl, openDesktopApp: () => { opened++ }, signedInAs: () => account })
    const { code } = await env.registry.mintEnrollmentCode('owner-1', new Date())
    here.membership.offerCode(code, 'owner-1')
    await here.membership.enroll('MacBook Air')
    here.membership.stop()
    here.messages.announceApprovals([{ id: 'ap-1', action: 'Install the printer driver as admin', requested_by: 'Legion' }])
    expect(shown).toHaveLength(1)
    expect(shown[0].options).toEqual({ title: 'Legion asks to go ahead', body: 'Install the printer driver as admin\nClick to answer in ScholarCal.' })
    // Held on to, so a click from notification history still works.
    expect(here.askedNotes.get('ap-1')).toBe(shown[0])
    shown[0].handlers.click()
    expect(opened).toBe(1)
    expect(here.askedNotes.size).toBe(0)
    // Answered somewhere else: its notification leaves this computer.
    here.messages.announceApprovals([{ id: 'ap-2', action: 'Restart the web server' }])
    here.messages.announceApprovals([])
    expect(shown[1].closed).toBe(true)
    expect(here.askedNotes.size).toBe(0)
    // Someone else is signed in to ScholarCal here: not theirs to see.
    account = 'someone-else'
    here.messages.announceApprovals([{ id: 'ap-3', action: 'Private' }])
    expect(shown).toHaveLength(2)
    // Signed out of the app: the robot still says so; answering needs the owner's sign-in.
    account = undefined
    here.messages.announceApprovals([{ id: 'ap-4', action: 'Later' }])
    expect(shown).toHaveLength(3)
  })

  it('TC-DEV-031-02: Codex reads its last message from a file; a failing agent reports failed with the reason', async () => {
    const { env, fetchImpl } = server()
    const bin = fakeAgents({ codex: 'cat > /dev/null\nwhile [ $# -gt 0 ]; do if [ "$1" = "--output-last-message" ]; then echo "Tests pass." > "$2"; fi; shift; done', claude: 'cat > /dev/null\necho "boom" >&2\nexit 3' })
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const pc = await machine(fetchImpl, env, 'Windows PC', bin)
    await mac.messages.sync()
    await mac.messages.send({ to: 'Windows PC', body: 'Run the tests', runtime: 'codex' })
    await mac.messages.send({ to: 'Windows PC', body: 'Break', runtime: 'claude-code' })
    await pc.messages.sync()
    await vi.waitFor(() => expect(env.messages.map((m: any) => m.status).sort()).toEqual(['answered', 'failed']))
    expect(env.messages.find((m: any) => m.runtime === 'codex').reply).toBe('Tests pass.')
    expect(env.messages.find((m: any) => m.runtime === 'claude-code').reply).toMatch(/Claude Code ended with an error[\s\S]*boom/)
  })

  it('agent jobs have no time limit by default (Ethan, Dec 20)', () => {
    const { JOB_TIMEOUT_MS } = load('./agent-runtimes.js')
    expect(JOB_TIMEOUT_MS).toBe(0)
    expect(new AgentRunner({ profile: mkdtempSync(join(tmpdir(), 'runner-')) }).timeoutMs).toBe(0)
  })

  it('TC-DEV-031-03: no agent installed, the time limit, and "ask me first" all end in a plain-words failure', async () => {
    const { env, fetchImpl } = server()
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const bare = await machine(fetchImpl, env, 'Bare', fakeAgents({}))
    const slow = await machine(fetchImpl, env, 'Slow', fakeAgents({ claude: 'cat > /dev/null\nsleep 30' }), { timeoutMs: 300 })
    const careful = await machine(fetchImpl, env, 'Careful', fakeAgents({ claude: CLAUDE.replace('$HOME_LOG', '/dev/null').replace('$PROMPT_LOG', '/dev/null') }), { confirm: async () => false })
    await mac.messages.sync()
    for (const to of ['Bare', 'Slow', 'Careful']) await mac.messages.send({ to, body: 'Go' })
    await Promise.all([bare.messages.sync(), slow.messages.sync(), careful.messages.sync()])
    await vi.waitFor(() => expect(env.messages.every((m: any) => m.status === 'failed')).toBe(true), { timeout: 5000 })
    const reply = (name: string) => env.messages.find((m: any) => m.to_device_id === env.devices.find((d: any) => d.name === name).id).reply
    expect(reply('Bare')).toMatch(/No agent is installed on this computer/)
    expect(reply('Slow')).toMatch(/time limit for a job/)
    expect(reply('Careful')).toBe('Declined on this computer.')
  })

  it('TC-DEV-031-04: a job accepted before a restart is reported as failed, never run a second time', async () => {
    const { env, fetchImpl } = server()
    const logs = mkdtempSync(join(tmpdir(), 'scholarcal-logs-'))
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const legion = await machine(fetchImpl, env, 'Legion', fakeAgents({ claude: `cat > /dev/null\necho ran >> ${join(logs, 'runs')}\necho '{"result":"again"}'` }))
    await mac.messages.sync()
    await mac.messages.send({ to: 'Legion', body: 'Long job' })
    // Delivered to a companion that started the job and then quit before answering.
    await env.messenger.collect(env.devices.find((d: any) => d.name === 'Legion'), new Date())
    new MessageJournal({ fs, profile: legion.profile }).accept(env.messages[0].id)
    legion.messages.journal = new MessageJournal({ fs, profile: legion.profile })
    await legion.messages.sync()
    await vi.waitFor(() => expect(env.messages[0]).toMatchObject({ status: 'failed', reply: expect.stringMatching(/restarted on this computer/) }))
    expect(fs.existsSync(join(logs, 'runs'))).toBe(false)
  })

  it('TC-DEV-031-05: a check-in whose answer is lost after the server handed over the job still runs it, once', async () => {
    const { env, fetchImpl } = server()
    const logs = mkdtempSync(join(tmpdir(), 'scholarcal-logs-'))
    let drop = true
    const flaky = async (url: string, init: RequestInit) => {
      const res = await fetchImpl(url, init)
      if (drop && new URL(url).pathname === '/api/devices/messages/sync') { drop = false; return new Response('{}', { status: 503 }) }
      return res
    }
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const legion = await machine(flaky, env, 'Legion', fakeAgents({ claude: `cat > /dev/null\necho ran >> ${join(logs, 'runs')}\necho '{"result":"Done once."}'` }))
    await mac.messages.sync()
    await mac.messages.send({ to: 'Legion', body: 'Go' })
    await legion.messages.sync() // the server marks it delivered; this computer never hears
    expect(env.messages[0].status).toBe('delivered')
    await legion.messages.sync()
    await legion.messages.sync()
    await vi.waitFor(() => expect(env.messages[0]).toMatchObject({ status: 'answered', reply: 'Done once.' }))
    expect(readFileSync(join(logs, 'runs'), 'utf8')).toBe('ran\n')
  })

  it('TC-DEV-031-06: an answer finished while offline is kept on disk and sent on a later check-in, also after a restart', async () => {
    const { env, fetchImpl } = server()
    let offline = false
    const net = async (url: string, init: RequestInit) => {
      if (offline) throw new Error('offline')
      return fetchImpl(url, init)
    }
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const legion = await machine(net, env, 'Legion', fakeAgents({ claude: `cat > /dev/null\necho '{"result":"Built it."}'` }))
    await mac.messages.sync()
    await mac.messages.send({ to: 'Legion', body: 'Build' })
    const realRun = legion.runner.run.bind(legion.runner)
    legion.runner.run = async (m: any) => { offline = true; return realRun(m) }
    await legion.messages.sync()
    await vi.waitFor(() => expect(new MessageJournal({ fs, profile: legion.profile }).pending()).toHaveLength(1))
    expect(env.messages[0].status).toBe('delivered')
    // ScholarCal restarts on that computer, then the internet returns.
    const again = new MachineMessages({ membership: legion.membership, runner: legion.runner, journal: new MessageJournal({ fs, profile: legion.profile }) })
    offline = false
    await again.sync()
    expect(env.messages[0]).toMatchObject({ status: 'answered', reply: 'Built it.' })
    expect(new MessageJournal({ fs, profile: legion.profile }).pending()).toHaveLength(0)
  })

  it('TC-DEV-031-07: an answer that arrives after the message expired does not make the computer forget it is yours', async () => {
    const { env, fetchImpl } = server()
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const legion = await machine(fetchImpl, env, 'Legion', fakeAgents({ claude: `cat > /dev/null\necho '{"result":"Late."}'` }))
    await mac.messages.sync()
    await mac.messages.send({ to: 'Legion', body: 'Slow one' })
    const realRun = legion.runner.run.bind(legion.runner)
    legion.runner.run = async (m: any) => { env.messages[0].expires_at = new Date(Date.now() - 1000).toISOString(); return realRun(m) }
    await legion.messages.sync()
    await vi.waitFor(() => expect(new MessageJournal({ fs, profile: legion.profile }).data.accepted).toEqual({}))
    expect(legion.membership.enrolled).toBe(true)
    // A machine removed from the list still forgets its key.
    await env.registry.remove('owner-1', env.devices.find((d: any) => d.name === 'Legion').id, new Date())
    await legion.messages.sync()
    expect(legion.membership.enrolled).toBe(false)
  })

  it('TC-DEV-031-08: Stop ends the job and the commands the agent started, also ones that ignore a polite stop', async () => {
    const { env, fetchImpl } = server()
    const logs = mkdtempSync(join(tmpdir(), 'scholarcal-logs-'))
    const pidFile = join(logs, 'pid')
    const mac = await machine(fetchImpl, env, 'MacBook Air', fakeAgents({}))
    const legion = await machine(fetchImpl, env, 'Legion', fakeAgents({ claude: `cat > /dev/null\nsleep 60 &\necho $! > ${pidFile}\nwait` }))
    await mac.messages.sync()
    await mac.messages.send({ to: 'Legion', body: 'Start a long build' })
    await legion.messages.sync()
    await vi.waitFor(() => expect(fs.existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim()).toBeTruthy())
    const pid = Number(readFileSync(pidFile, 'utf8'))
    expect(() => process.kill(pid, 0)).not.toThrow()
    legion.runner.stopAll()
    await vi.waitFor(() => expect(env.messages[0]).toMatchObject({ status: 'failed', reply: 'The job was stopped on this computer.' }))
    // Gone, or ended and waiting to be collected (a container's init may not collect it).
    const ended = () => { try { return / Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) } catch { return true } }
    await vi.waitFor(() => expect(ended()).toBe(true))
  })
})
