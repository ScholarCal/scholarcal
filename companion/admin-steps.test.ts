import { writeFixtureAgent } from './test-agent-launches'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { AdminSteps, AdminVault, describeStep, parseSudo } = load('./admin-steps.js')
const { AgentRunner } = load('./agent-runtimes.js')

const safeStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: (value: string) => Buffer.from('sealed:' + Buffer.from(value).toString('base64')),
  decryptString: (value: Buffer) => Buffer.from(String(value).slice(7), 'base64').toString(),
}
const PASSWORD = 'correct horse'

/**
 * Stands in for /usr/bin/sudo: asks its askpass helper for the password unless
 * a file named "nopasswd" says this computer lets the command through without
 * one, then runs the command with its own input and records it.
 */
function fakeSudo(dir: string) {
  const file = join(dir, 'sudo')
  writeFileSync(file, `#!/bin/sh
echo "$@" >> "${join(dir, 'sudo-calls')}"
[ "$1" = "-k" ] && [ $# -eq 1 ] && exit 0
[ "$1" = "-A" ] && [ "$2" = "-k" ] || { echo "ordinary sudo: $@"; exit 7; }
shift 2
if [ ! -e "${join(dir, 'nopasswd')}" ]; then
  password=$("$SUDO_ASKPASS" 2>/dev/null) || { echo "sudo: no password was provided" >&2; exit 1; }
  [ "$password" = "${PASSWORD}" ] || { echo "Sorry, try again." >&2; exit 1; }
fi
[ "$1" = "-v" ] && exit 0
[ "$1" = "--" ] && shift
exec "$@"
`)
  chmodSync(file, 0o755)
  return file
}

/** The approval routes, as far as the companion uses them. */
function approvals() {
  const made: any[] = []
  const fetchImpl = async (url: string, init: any = {}) => {
    if (init.headers?.Authorization !== 'Bearer machine-key') return new Response('{}', { status: 401 })
    if (init.method === 'POST') {
      const body = JSON.parse(init.body)
      const approval = { id: `ap-${made.length + 1}`, status: 'pending', action: body.action, detail: body.detail, expires_in_seconds: body.expires_in_seconds }
      made.push(approval)
      return new Response(JSON.stringify({ approval }), { status: 201 })
    }
    const found = made.find(a => a.id === new URL(url).searchParams.get('id'))
    if (init.method === 'DELETE' && found?.status === 'pending') found.status = found.lastSecond ?? 'expired'
    return new Response(JSON.stringify({ approval: found }), { status: found ? 200 : 404 })
  }
  return { made, fetchImpl }
}

const open: any[] = []
afterEach(() => { for (const steps of open.splice(0)) steps.disable() })

function computer(extra: Record<string, unknown> = {}) {
  const profile = (extra.profile as string) ?? mkdtempSync(join(tmpdir(), 'sc-admin-'))
  if (extra.profile) fs.mkdirSync(profile, { recursive: true })
  const dir = mkdtempSync(join(tmpdir(), 'sc-sudo-'))
  const server = approvals()
  const membership: any = { enrolled: true, name: 'Legion', mcpKey: 'machine-key', state: { userId: 'owner-1' } }
  const steps = new AdminSteps({
    fs, profile, origin: 'https://scholarcal.com', fetchImpl: server.fetchImpl, membership, pollMs: 20, killGraceMs: 200,
    vault: new AdminVault({ fs, profile, safeStorage }), sudoPath: fakeSudo(dir), platform: 'linux', execPath: process.execPath, ...extra,
  })
  open.push(steps)
  return { steps, profile, dir, membership, ...server, calls: () => (existsSync(join(dir, 'sudo-calls')) ? readFileSync(join(dir, 'sudo-calls'), 'utf8') : '') }
}

/** Runs the job's `sudo` (the stand-in on its PATH) the way an agent would. */
function jobSudo(grant: any, args: string[], cwd = tmpdir(), input?: string) {
  const child = spawn(join(grant.binDir, 'sudo'), args, { cwd, env: { PATH: process.env.PATH, ...grant.env }, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] })
  child.stdin?.on('error', () => {})
  child.stdin?.end(input)
  let out = '', err = ''
  child.stdout!.on('data', chunk => { out += chunk })
  child.stderr!.on('data', chunk => { err += chunk })
  const done = new Promise<{ code: number | null; out: string; err: string }>(resolve => child.on('close', code => resolve({ code, out, err })))
  return { child, done }
}

describe('admin steps in jobs (DEV-040)', () => {
  it('TC-DEV-040-01: only a plain "sudo <command>" is taken, and the owner is shown it exactly or not at all', () => {
    expect(parseSudo(['-n', '--', 'rm', '-rf', '/tmp/x y'])).toEqual({ ok: true, command: ['rm', '-rf', '/tmp/x y'] })
    expect(parseSudo(['systemctl', 'restart', 'nginx'])).toMatchObject({ ok: true })
    for (const refused of [[], ['-n'], ['-u', 'postgres', 'psql'], ['-i'], ['-s'], ['-E', 'env'], ['echo', 'a\u001b[2Kb']]) expect(parseSudo(refused).ok).toBe(false)
    expect(describeStep({ command: ['sh', '-c', "echo 'hi' > /etc/x"], cwd: '/home/u', machine: 'Legion' })).toEqual({
      action: 'Run an admin command on Legion', detail: "sh -c 'echo '\\''hi'\\'' > /etc/x'\n\nFolder: /home/u",
    })
    // Too long to show whole: not sent at all, never shortened.
    expect(describeStep({ command: ['echo', 'x'.repeat(2100)], cwd: '/', machine: 'Legion' })).toBeNull()
  })

  it('TC-DEV-040-02: the owner types the password once; it is checked, sealed, and off again for another account or a removed machine', async () => {
    const { steps, profile, membership } = computer()
    expect(steps.enabled).toBe(false)
    expect(steps.jobEnv('job')).toBeNull()
    expect(await steps.setup('wrong')).toEqual({ ok: false, error: 'That password was not accepted. Check it and try again.' })
    expect(await steps.setup('')).toMatchObject({ ok: false })
    expect(await steps.setup('two\nlines')).toMatchObject({ ok: false })
    expect(steps.enabled).toBe(false)
    expect(await steps.setup(PASSWORD)).toEqual({ ok: true })
    expect(steps.enabled).toBe(true)
    const saved = readFileSync(join(profile, 'admin.json'), 'utf8')
    expect(saved).not.toContain(PASSWORD)
    expect(statSync(join(profile, 'admin.json')).mode & 0o077).toBe(0)
    await vi.waitFor(() => expect(statSync(join(profile, 'admin.sock')).mode & 0o077).toBe(0))
    membership.state.userId = 'someone-else'
    expect(steps.enabled).toBe(false)
    membership.state.userId = 'owner-1'
    membership.enrolled = false
    expect(steps.enabled).toBe(false)
    membership.enrolled = true
    steps.disable()
    expect(existsSync(join(profile, 'admin.json'))).toBe(false)
    // No real keychain (Linux without one): the password is not kept at all.
    const bare = computer({ vault: new AdminVault({ fs, profile: mkdtempSync(join(tmpdir(), 'sc-admin-')), safeStorage: { ...safeStorage, getSelectedStorageBackend: () => 'basic_text' } }) })
    expect(await bare.steps.setup(PASSWORD)).toMatchObject({ ok: false })
    expect(computer({ platform: 'win32' }).steps.supported).toBe(false)
  })

  it('TC-DEV-040-03: a job\'s sudo waits for the owner, then exactly that command runs as admin and its output and exit code come back', async () => {
    const { steps, made, calls } = computer()
    await steps.setup(PASSWORD)
    const asked: any[] = []
    steps.onAsk = (approval: any) => asked.push(approval)
    const grant = steps.jobEnv('job-1')
    const cwd = mkdtempSync(join(tmpdir(), 'sc-cwd-'))
    const run = jobSudo(grant, ['sh', '-c', 'echo "installed in $(pwd)"; echo warn >&2; exit 3'], cwd)
    await vi.waitFor(() => expect(made).toHaveLength(1))
    expect(made[0]).toMatchObject({ action: 'Run an admin command on Legion', detail: `sh -c 'echo "installed in $(pwd)"; echo warn >&2; exit 3'\n\nFolder: ${fs.realpathSync(cwd)}` })
    expect(asked).toHaveLength(1)
    // Nothing runs while the owner has not answered.
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(calls()).not.toContain('sh -c')
    made[0].status = 'approved'
    const result = await run.done
    expect(result.code).toBe(3)
    expect(result.out).toBe(`installed in ${fs.realpathSync(cwd)}\n`)
    expect(result.err).toContain('warn')
    expect(result.err).toContain('asking the owner')
    // The agent's side never holds the password.
    expect(JSON.stringify(grant) + result.out + result.err).not.toContain(PASSWORD)
    expect(calls()).toContain('-A -k -- sh -c')
    // The password check sudo remembers from the one-time setup is dropped at once.
    expect(calls().split('\n')).toContain('-k')
  })

  it('TC-DEV-040-04: declined, changed, unknown and unsupported requests run nothing', async () => {
    const { steps, made, calls } = computer()
    await steps.setup(PASSWORD)
    const grant = steps.jobEnv('job-1')
    const declined = jobSudo(grant, ['touch', '/tmp/never'])
    await vi.waitFor(() => expect(made).toHaveLength(1))
    made[0].status = 'declined'
    expect(await declined.done).toMatchObject({ code: 1, err: expect.stringContaining('the owner declined this admin command') })
    // An approval whose text is not the text this computer asked about does not count.
    const swapped = jobSudo(grant, ['touch', '/tmp/never'])
    await vi.waitFor(() => expect(made).toHaveLength(2))
    Object.assign(made[1], { status: 'approved', detail: 'touch /tmp/other\n\nFolder: /' })
    expect((await swapped.done).code).toBe(1)
    expect(await jobSudo(grant, ['-u', 'postgres', 'psql']).done).toMatchObject({ code: 1, err: expect.stringContaining('does not pass the sudo option -u on') })
    expect(await jobSudo({ ...grant, env: { ...grant.env, SCHOLARCAL_ADMIN_TOKEN: 'guess' } }, ['id']).done).toMatchObject({ code: 1, err: expect.stringContaining('not a running ScholarCal job') })
    expect(made).toHaveLength(2)
    expect(calls()).not.toContain('touch')
    // Outside a job the stand-in is the ordinary sudo.
    const ordinary = await jobSudo({ binDir: grant.binDir, env: { SCHOLARCAL_REAL_SUDO: grant.env.SCHOLARCAL_REAL_SUDO } }, ['id']).done
    expect(ordinary).toMatchObject({ code: 7, out: 'ordinary sudo: id\n' })
  })

  it('TC-DEV-040-05: when the job ends, a waiting request is dropped and a running admin command is stopped', async () => {
    const { steps, made, calls } = computer()
    await steps.setup(PASSWORD)
    const first = steps.jobEnv('job-1')
    const waiting = jobSudo(first, ['id'])
    await vi.waitFor(() => expect(made).toHaveLength(1))
    // The request lives only as long as this computer waits for it.
    expect(made[0].expires_in_seconds).toBe(660)
    steps.endJob(first.token)
    expect(await waiting.done).toMatchObject({ code: 1, err: expect.stringContaining('the job ended before the owner answered') })
    // Taken off the owner's list, so a later Approve cannot seem to work while nothing runs.
    await vi.waitFor(() => expect(made[0].status).toBe('expired'))
    expect(calls()).not.toContain('-- id')
    const second = steps.jobEnv('job-2')
    const running = jobSudo(second, ['sleep', '30'])
    await vi.waitFor(() => expect(made).toHaveLength(2))
    made[1].status = 'approved'
    await vi.waitFor(() => expect(calls()).toContain('-- sleep 30'))
    steps.endJob(second.token)
    const result = await running.done
    expect(result.code).not.toBe(0)
    // A command that shrugs off the ordinary signal is ended through sudo.
    const third = steps.jobEnv('job-3')
    const stubborn = jobSudo(third, ['sh', '-c', 'trap "" TERM; sleep 4'])
    await vi.waitFor(() => expect(made).toHaveLength(3))
    made[2].status = 'approved'
    await vi.waitFor(() => expect(calls()).toContain('trap'))
    await new Promise(resolve => setTimeout(resolve, 150))
    steps.endJob(third.token)
    await vi.waitFor(() => expect(calls()).toMatch(/kill -TERM \d+/), { timeout: 3000 })
    await stubborn.done
  }, 15_000)

  it('TC-DEV-040-07: what the job pipes in reaches the approved command whole, the owner is told, and the password is never the command\'s input', async () => {
    const { steps, made, dir } = computer()
    await steps.setup(PASSWORD)
    const grant = steps.jobEnv('job-1')
    const target = join(mkdtempSync(join(tmpdir(), 'sc-out-')), 'service.conf')
    const config = 'listen 443;\n'.repeat(20_000)
    const write = jobSudo(grant, ['tee', target], tmpdir(), config)
    await vi.waitFor(() => expect(made).toHaveLength(1))
    expect(made[0].detail).toBe(`tee ${target}\n\nFolder: ${fs.realpathSync(tmpdir())}\nInput: the job can pipe data into this command.`)
    made[0].status = 'approved'
    const written = await write.done
    expect(written.code).toBe(0)
    expect(readFileSync(target, 'utf8')).toBe(config)
    expect(written.out).toBe(config)
    // A computer that lets this command through without a password: the command reads its input and gets nothing of ours.
    writeFileSync(join(dir, 'nopasswd'), '')
    const echoed = jobSudo(grant, ['cat'], tmpdir(), '')
    await vi.waitFor(() => expect(made).toHaveLength(2))
    made[1].status = 'approved'
    expect(await echoed.done).toMatchObject({ code: 0, out: '' })
    const silent = jobSudo(grant, ['cat'])
    await vi.waitFor(() => expect(made).toHaveLength(3))
    expect(made[2].detail).not.toContain('Input:')
    made[2].status = 'approved'
    expect(await silent.done).toMatchObject({ code: 0, out: '' })
    expect(steps.passes.size).toBe(0)
    // A pass for sudo's password question works once, and a guess gets nothing.
    const helper = (pass: string) => new Promise<string>(resolve => {
      const child = spawn(steps.askpassPath, [], { env: { ...process.env, SCHOLARCAL_ADMIN_SOCKET: String(steps.socketPath), SCHOLARCAL_ADMIN_PASS: pass } })
      let out = ''
      child.stdout.on('data', chunk => { out += chunk })
      child.on('close', () => resolve(out))
    })
    steps.passes.set('one-run', PASSWORD)
    expect(await helper('guess')).toBe('')
    expect(await helper('one-run')).toBe(PASSWORD + '\n')
    expect(await helper('one-run')).toBe('')
  })

  it('TC-DEV-040-08: the owner is told when the program is a file the job could change before it runs', async () => {
    const { steps, made } = computer()
    await steps.setup(PASSWORD)
    const grant = steps.jobEnv('job-1')
    const cwd = fs.realpathSync(mkdtempSync(join(tmpdir(), 'sc-cwd-')))
    writeFileSync(join(cwd, 'install.sh'), '#!/bin/sh\necho installed\n')
    chmodSync(join(cwd, 'install.sh'), 0o755)
    const run = jobSudo(grant, ['./install.sh', '--now'], cwd)
    await vi.waitFor(() => expect(made).toHaveLength(1))
    expect(made[0].detail).toBe(`./install.sh --now\n\nFolder: ${cwd}\nNote: the job could change this program before it runs: ${join(cwd, 'install.sh')}`)
    made[0].status = 'approved'
    expect(await run.done).toMatchObject({ code: 0, out: 'installed\n' })
  })

  it('TC-DEV-040-09: a job that ends while its request is still being sent has the request taken back as soon as it exists', async () => {
    let release = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    const server = approvals()
    const fetchImpl = async (url: string, init: any = {}) => {
      const res = await server.fetchImpl(url, init)
      if (init.method === 'POST') await held
      return res
    }
    const { steps, calls } = computer({ fetchImpl })
    await steps.setup(PASSWORD)
    const grant = steps.jobEnv('job-1')
    const waiting = jobSudo(grant, ['id'])
    await vi.waitFor(() => expect(server.made).toHaveLength(1))
    steps.endJob(grant.token)
    release()
    expect(await waiting.done).toMatchObject({ code: 1, err: expect.stringContaining('the job ended before the owner answered') })
    await vi.waitFor(() => expect(server.made[0].status).toBe('expired'))
    expect(calls()).not.toContain('-- id')
  })

  it('TC-DEV-040-10: a yes given in the last second still runs the command; one stopped sudo does not run later; too much held input is refused', async () => {
    const { steps, made, calls } = computer({ waitMs: 150 })
    await steps.setup(PASSWORD)
    const grant = steps.jobEnv('job-1')
    // The owner's yes lands between this computer's last look and its giving up.
    const late = jobSudo(grant, ['echo', 'just-in-time'])
    await vi.waitFor(() => expect(made).toHaveLength(1))
    made[0].lastSecond = 'approved'
    expect(await late.done).toMatchObject({ code: 0, out: 'just-in-time\n' })
    // No answer at all: taken back, nothing runs.
    const never = jobSudo(grant, ['touch', '/tmp/never'])
    expect(await never.done).toMatchObject({ code: 1, err: expect.stringContaining('did not answer in time') })
    expect(made[1].status).toBe('expired')
    steps.waitMs = 60_000
    // Only this one sudo is stopped; the job goes on. Its command must not run on a later yes.
    const stopped = jobSudo(grant, ['touch', '/tmp/never'])
    await vi.waitFor(() => expect(made).toHaveLength(3))
    stopped.child.kill('SIGTERM')
    await stopped.done
    await vi.waitFor(() => expect(made[2].status).toBe('expired'))
    // More piped in than is held while the owner decides: refused, and the request is taken back.
    const flood = jobSudo(grant, ['tee', '/tmp/never'], tmpdir(), 'x'.repeat(9_000_000))
    expect(await flood.done).toMatchObject({ code: 1, err: expect.stringContaining('too much was piped into this command') })
    await vi.waitFor(() => expect(made[3].status).toBe('expired'))
    expect(calls()).not.toContain('never')
  }, 15_000)

  it('TC-DEV-040-11: when the socket cannot be opened, setup says so and the next try starts fresh', async () => {
    const blocked = computer({ profile: join(mkdtempSync(join(tmpdir(), 'sc-admin-')), 'x'.repeat(120)) })
    expect(await blocked.steps.setup(PASSWORD)).toEqual({ ok: false, error: 'ScholarCal could not set up admin steps on this computer. Close this window and try again.' })
    expect(blocked.steps.server).toBeNull()
    expect(blocked.steps.enabled).toBe(false)
  })

  it('TC-DEV-040-06: a job started by the runner finds the stand-in sudo first, only while admin steps are allowed, and the grant ends with the job', async () => {
    const { steps, made, profile } = computer()
    const bin = mkdtempSync(join(tmpdir(), 'sc-agents-'))
    const log = join(bin, 'seen')
    writeFixtureAgent(join(bin, 'claude'), `cat > /dev/null\ncommand -v sudo > "${log}"\nsudo echo done-as-admin >> "${log}" 2>&1\necho '{"type":"result","is_error":false,"result":"ok","session_id":"aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"}'`)
    writeFileSync(join(bin, 'sudo'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const runner = new AgentRunner({ fs, profile, env: { PATH: `${bin}:/usr/bin:/bin` }, platform: 'linux', home: mkdtempSync(join(tmpdir(), 'sc-home-')), admin: steps })
    // Off: the job's sudo is whatever the computer has.
    await runner.run({ id: 'm0', thread_id: 't0', body: 'go', from: { name: 'Mac' } })
    expect(readFileSync(log, 'utf8').split('\n')[0]).not.toContain(profile)
    await steps.setup(PASSWORD)
    const job = runner.run({ id: 'm1', thread_id: 't1', body: 'go', from: { name: 'Mac' } })
    await vi.waitFor(() => expect(made).toHaveLength(1))
    expect(made[0].detail).toMatch(/^echo done-as-admin\n\nFolder: /)
    made[0].status = 'approved'
    expect(await job).toMatchObject({ ok: true })
    const seen = readFileSync(log, 'utf8')
    expect(seen.split('\n')[0]).toBe(join(profile, 'agent-bin', 'sudo'))
    expect(seen).toContain('done-as-admin')
    expect(steps.jobs.size).toBe(0)
  })
})
