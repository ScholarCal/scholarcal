import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { AgentMachine } = load('./agents.js')
const { AgentRunner } = load('./agent-runtimes.js')
const { MachineMessages } = load('./messages.js')
const message = { id: 'job', thread_id: 'thread', body: 'Hello' }

type AgentOutput = { stdout?: string; stderr?: string; code?: number; delayMs?: number }

function fixture(bin: string, files: string[] = [], platform = 'linux', options: {
  localFiles?: Record<string, string>; outputs?: AgentOutput[]; timeoutMs?: number; env?: Record<string, string>
  installDir?: string
} = {}) {
  const installed = [bin, ...files].map(file => join(options.installDir ?? 'install dir', file))
  const saved = new Map(Object.entries(options.localFiles ?? {}))
  const session = '12345678-1234-1234-1234-123456789abc'
  const fs = {
    statSync: (file: string) => ({ isFile: () => installed.includes(file) || saved.has(file) }),
    readFileSync: (file: string) => {
      if (!saved.has(file)) throw new Error('Missing')
      return saved.get(file)
    },
    writeFileSync: (file: string, contents: string) => saved.set(file, contents),
    appendFileSync: vi.fn(), rmSync: vi.fn(),
  }
  const spawn = vi.fn((_bin: string, _args: string[], _options: { shell: boolean; env: Record<string, string> }) => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    const output = options.outputs?.shift()
    const finish = () => {
      child.stdout.write(output?.stdout ?? (bin.startsWith('codex')
        ? JSON.stringify({ type: 'thread.started', thread_id: session }) + '\n'
        : JSON.stringify({ result: 'Done', session_id: session })))
      child.stderr.write(output?.stderr ?? '')
      child.emit('close', output?.code ?? 0)
    }
    if (output?.delayMs) setTimeout(finish, output.delayMs)
    else queueMicrotask(finish)
    return child
  })
  const runner = new AgentRunner({ fs, spawn, env: options.env ?? { PATH: 'install dir' }, profile: 'profile', home: 'owner', platform, timeoutMs: options.timeoutMs })
  return { runner, spawn, session }
}

describe('agent launch isolation', () => {
  it('blocks the real launcher before it starts an unregistered executable', async () => {
    const { runner } = fixture('codex')
    runner.spawn = load('node:child_process').spawn
    expect(await runner.run({ ...message, runtime: 'codex' })).toMatchObject({
      ok: false, text: expect.stringContaining('Tests may only launch registered fixture agents'),
    })
  })

  it('also blocks synchronous CLI probes', () => {
    const empty = mkdtempSync(join(tmpdir(), 'scholarcal-no-cli-'))
    try {
      expect(() => load('node:child_process').execFileSync(join(empty, 'codex'), ['--version']))
        .toThrow('Tests may only launch registered fixture agents')
    } finally { rmSync(empty, { recursive: true }) }
  })
})

describe('the Windows search path (DEV-031)', () => {
  // Windows usually names the variable Path, and a plain copy of process.env is case-sensitive.
  const searchPath = ['install dir', 'nodejs', 'system32'].join(delimiter)
  const pathKeys = (env: Record<string, string>) => Object.keys(env).filter(key => key.toUpperCase() === 'PATH')

  it.each(['Path', 'PATH', 'path'])('TC-DEV-031-09: finds the agent and gives the job the whole search path when it is named %s', async key => {
    const { runner, spawn } = fixture('codex.cmd', [], 'win32', { env: { [key]: searchPath, SystemRoot: 'windows' } })
    expect(await runner.run({ ...message, runtime: 'codex' })).toMatchObject({ ok: true })
    const { env } = spawn.mock.calls[0][2]
    expect(pathKeys(env)).toEqual(['PATH'])
    expect(env.PATH.split(delimiter)).toEqual(expect.arrayContaining(['install dir', 'nodejs', 'system32']))
    expect(env.SystemRoot).toBe('windows')
  })

  it('TC-DEV-031-10: uses the name Windows itself would use when a copy holds both', async () => {
    const { runner, spawn } = fixture('codex.cmd', [], 'win32', { env: { Path: 'stale', PATH: searchPath } })
    expect(await runner.run({ ...message, runtime: 'codex' })).toMatchObject({ ok: true })
    const { env } = spawn.mock.calls[0][2]
    expect(pathKeys(env)).toEqual(['PATH'])
    expect(env.PATH.split(delimiter)).not.toContain('stale')
  })

  it('TC-DEV-031-11: keeps names case-sensitive on macOS and Linux', async () => {
    const { runner, spawn } = fixture('codex', [], 'linux', { env: { PATH: 'install dir', Path: 'unrelated' } })
    expect(await runner.run({ ...message, runtime: 'codex' })).toMatchObject({ ok: true })
    const { env } = spawn.mock.calls[0][2]
    expect(env.Path).toBe('unrelated')
    expect(env.PATH.split(delimiter)).not.toContain('unrelated')
  })

  const entry = join('node_modules', '@openai', 'codex', 'bin', 'codex.js')
  const root = process.platform === 'win32' ? 'C:\\' : '/'
  const login = {
    Path: join(root, 'Windows', 'System32'), APPDATA: join(root, 'Roaming'), LOCALAPPDATA: join(root, 'Local'),
    ProgramFiles: join(root, 'Program Files'), 'ProgramFiles(x86)': join(root, 'Program Files (x86)'),
    NVM_SYMLINK: join(root, 'nvm-link'), FNM_MULTISHELL_PATH: join(root, 'fnm-current'),
  }
  const custom = { ...login, VOLTA_HOME: join(root, 'volta'), FNM_DIR: join(root, 'fnm'), SCOOP: join(root, 'scoop') }
  const npm = join(login.APPDATA, 'npm')

  it.each([
    [join(login.ProgramFiles, 'nodejs'), login],
    [join(login['ProgramFiles(x86)'], 'nodejs'), login],
    [join(login.LOCALAPPDATA, 'Programs', 'nodejs'), login],
    [login.NVM_SYMLINK, login],
    [join(login.LOCALAPPDATA, 'Volta', 'bin'), login],
    [join(custom.VOLTA_HOME, 'bin'), custom],
    [login.FNM_MULTISHELL_PATH, login],
    [join(login.APPDATA, 'fnm', 'aliases', 'default'), login],
    [join(custom.FNM_DIR, 'aliases', 'default'), custom],
    [join('owner', 'scoop', 'shims'), login],
    [join(custom.SCOOP, 'shims'), custom],
  ])('TC-DEV-031-12: launches the npm entry with Node from %s missing from the login PATH', async (dir, env) => {
    const node = join(dir, 'node.exe')
    const { runner, spawn } = fixture('codex.cmd', [entry], 'win32', {
      installDir: npm, env, localFiles: { [node]: '' },
    })
    expect(await runner.run({ ...message, runtime: 'codex' })).toMatchObject({ ok: true })
    const [bin, args, options] = spawn.mock.calls[0]
    expect(bin).toBe(node)
    expect(args.slice(0, 2)).toEqual([join(npm, entry), 'exec'])
    expect(options.shell).toBe(false)
    expect(options.env.PATH.split(delimiter)).toEqual([npm, login.Path, join('owner', '.local', 'bin'), dir])
  })

  it.each([undefined, 'gpt-6.2'])('TC-DEV-031-13: reports missing Node without running the npm shim (model %s)', async model => {
    const { runner, spawn } = fixture('codex.cmd', [entry], 'win32', { installDir: npm, env: login })
    const result = await runner.run({ ...message, runtime: 'codex', model })
    expect(result).toMatchObject({ ok: false, text: expect.stringContaining('Node.js not found; install it or add it to PATH') })
    expect(spawn).not.toHaveBeenCalled()
  })
})

describe('per-message model selection (DEV-044)', () => {
  it.each([['codex', 'codex', '-m', 'resume'], ['claude-code', 'claude', '--model', '--resume']])('chooses a model per turn in a resumed %s chat', async (runtime, bin, flag, resume) => {
    const { runner, spawn, session } = fixture(bin)
    const model = 'Org/model_1.2:tag'
    await runner.run({ ...message, runtime, model })
    const [, args, options] = spawn.mock.calls[0]
    expect(options.shell).toBe(false)
    expect(args.slice(args.indexOf(flag), args.indexOf(flag) + 2)).toEqual([flag, model])
    await runner.run({ ...message, id: 'follow-up', runtime, model: 'x'.repeat(128) })
    const [, followUpArgs] = spawn.mock.calls[1]
    expect(followUpArgs.slice(followUpArgs.indexOf(resume), followUpArgs.indexOf(resume) + 2)).toEqual([resume, session])
    expect(followUpArgs.slice(followUpArgs.indexOf(flag), followUpArgs.indexOf(flag) + 2)).toEqual([flag, 'x'.repeat(128)])
    await runner.run({ ...message, id: 'third-turn', runtime, model: null })
    expect(spawn.mock.calls[2][1]).toContain(session)
    expect(spawn.mock.calls[2][1]).not.toContain(flag)
    await runner.run({ ...message, id: 'legacy-turn', runtime })
    expect(spawn.mock.calls[3][1]).not.toContain(flag)
  })

  it('launches a Windows npm Codex entry point without a shell even with spaces in its path', async () => {
    const entry = join('node_modules', '@openai', 'codex', 'bin', 'codex.js')
    const { runner, spawn } = fixture('codex.cmd', [entry, 'node.exe'], 'win32')
    await runner.run({ ...message, runtime: 'codex', model: 'gpt-6.2' })
    const [bin, args, options] = spawn.mock.calls[0]
    expect(options.shell).toBe(false)
    expect(bin).toBe(join('install dir', 'node.exe'))
    expect(args[0]).toBe(join('install dir', entry))
    expect(args.slice(args.indexOf('-m'), args.indexOf('-m') + 2)).toEqual(['-m', 'gpt-6.2'])
  })

  it('launches a Windows npm Claude Code wrapper directly through Node', async () => {
    const entry = join('node_modules', '@anthropic-ai', 'claude-code', 'cli-wrapper.cjs')
    const { runner, spawn } = fixture('claude.cmd', [entry, 'node.exe'], 'win32')
    await runner.run({ ...message, runtime: 'claude-code', model: 'sonnet' })
    const [bin, args, options] = spawn.mock.calls[0]
    expect(options.shell).toBe(false)
    expect(bin).toBe(join('install dir', 'node.exe'))
    expect(args[0]).toBe(join('install dir', entry))
    expect(args.slice(args.indexOf('--model'), args.indexOf('--model') + 2)).toEqual(['--model', 'sonnet'])
  })

  it('does not launch an unrecognized Windows batch shim with a model argument', async () => {
    const { runner, spawn } = fixture('codex.cmd', [], 'win32')
    expect(await runner.run({ ...message, runtime: 'codex', model: 'gpt-6.2' })).toMatchObject({ ok: false })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('refuses malformed delivered IDs before starting an agent', async () => {
    const { runner, spawn } = fixture('codex')
    for (const model of ['--flag', 'foo\n', 'bad model', 'model&foo', 42]) {
      expect(await runner.run({ ...message, runtime: 'codex', model })).toMatchObject({ ok: false })
    }
    expect(spawn).not.toHaveBeenCalled()
  })

  it('includes the model in signed sends from the window only when supplied', async () => {
    const signedPost = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    const messages = new MachineMessages({ membership: { signedPost } })
    const handle = vi.fn()
    const senderFrame = { url: 'file:///message.html' }
    const sender = { mainFrame: senderFrame }
    const window = { isDestroyed: () => false, webContents: sender }
    AgentMachine.prototype.registerIpc.call({ electron: { ipcMain: { handle } }, messages, window })
    const send = handle.mock.calls.find(([channel]) => channel === 'agent-messages:send')![1]
    await send({ sender, senderFrame }, { to: 'pc', body: 'Hi', model: 'sonnet' })
    await send({ sender, senderFrame }, { to: 'pc', body: 'Again' })
    expect(signedPost.mock.calls[0][1]).toMatchObject({ model: 'sonnet' })
    expect(signedPost.mock.calls[1][1]).not.toHaveProperty('model')
  })
})


describe('runtime model refusal (DEV-046)', () => {
  const refused = (model: string, delayMs?: number): AgentOutput => ({
    code: 1, delayMs,
    stdout: JSON.stringify({ type: 'turn.failed', error: {
      message: `The '${model}' model is not supported when using Codex with a ChatGPT account.`,
    } }),
  })
  const answered: AgentOutput = {
    stdout: JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Answer from the second attempt.' } }),
  }
  const localFiles = {
    [join('owner', '.codex', 'config.toml')]: 'model = "retired"',
    [join('owner', '.codex', 'models_cache.json')]: JSON.stringify({ models: [
      { slug: 'retired', visibility: 'list' }, { slug: 'backup', visibility: 'list' },
      { slug: 'hidden', visibility: 'hide' }, { slug: 'other', visibility: 'list' },
    ] }),
  }

  it('TC-DEV-046-01: an explicit refusal lists valid alternatives and starts only one agent', async () => {
    const { runner, spawn } = fixture('codex', [], 'linux', { localFiles, outputs: [refused('chosen')] })
    const result = await runner.run({ ...message, runtime: 'codex', model: 'chosen' })
    expect(result).toMatchObject({ ok: false, text: expect.stringContaining('Available models: retired, backup, other') })
    expect(result.text).toContain('chosen')
    expect(result.text).not.toContain('hidden')
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('TC-DEV-046-02: retries the refused default once and names the model that answered', async () => {
    const { runner, spawn } = fixture('codex', [], 'linux', { localFiles, outputs: [refused('retired'), answered] })
    const result = await runner.run({ ...message, runtime: 'codex' })
    expect(result).toMatchObject({ ok: true, runtime: 'codex' })
    expect(result.text).toContain('retired')
    expect(result.text).toContain('backup')
    expect(result.text).toContain('Answer from the second attempt.')
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(spawn.mock.calls[0][1]).not.toContain('-m')
    const args = spawn.mock.calls[1][1]
    expect(args.slice(args.indexOf('-m'), args.indexOf('-m') + 2)).toEqual(['-m', 'backup'])
  })

  it('TC-DEV-046-03: a rejected replacement ends the job even when another model is listed', async () => {
    const { runner, spawn } = fixture('codex', [], 'linux', { localFiles, outputs: [refused('retired'), refused('backup')] })
    const result = await runner.run({ ...message })
    expect(result.ok).toBe(false)
    expect(result.text).toContain('backup')
    expect(result.text).toContain('other')
    expect(spawn).toHaveBeenCalledTimes(2)
  })

  it('TC-DEV-046-04: both attempts share the original deadline', async () => {
    vi.useFakeTimers()
    try {
      const { runner, spawn } = fixture('codex', [], 'linux', {
        localFiles, timeoutMs: 120_000,
        outputs: [refused('retired', 75_000), { ...answered, delayMs: 50_000 }],
      })
      let settled = false
      const job = runner.run({ ...message }).then((result: unknown) => { settled = true; return result })
      await vi.advanceTimersByTimeAsync(119_999)
      expect(spawn).toHaveBeenCalledTimes(2)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(settled).toBe(true)
      expect(await job).toMatchObject({ ok: false, text: expect.stringContaining('Stopped after 2 minutes') })
    } finally { vi.useRealTimers() }
  })

  it('TC-DEV-046-06: reports the Claude model behind a replacement alias when the result names it', async () => {
    const { runner, spawn } = fixture('claude', [], 'linux', { outputs: [
      { code: 1, stdout: JSON.stringify({ is_error: true, errors: ['model_not_found'] }) },
      { stdout: JSON.stringify({ result: 'Recovered.', modelUsage: { 'claude-sonnet-example': {} } }) },
    ] })
    const result = await runner.run({ ...message, runtime: 'claude-code' })
    expect(result).toMatchObject({ ok: true, text: expect.stringContaining('Answered by claude-sonnet-example.') })
    expect(spawn.mock.calls[1][1]).toContain('sonnet')
  })

  it('TC-DEV-046-07: does not replay a turn that already started executing a command', async () => {
    const failure = refused('retired')
    failure.stdout = JSON.stringify({ type: 'item.started', item: { type: 'command_execution' } }) + '\n' + failure.stdout
    const { runner, spawn } = fixture('codex', [], 'linux', { localFiles, outputs: [failure] })
    expect(await runner.run({ ...message })).toMatchObject({ ok: false, text: expect.stringContaining('Available models: backup, other') })
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('TC-DEV-046-05: handles Claude model errors, but leaves usage limits alone', async () => {
    const badModel = "There's an issue with the selected model (unknown). It may not exist or you may not have access to it."
    const { runner, spawn } = fixture('claude', [], 'linux', { outputs: [
      { code: 1, stderr: badModel },
      { code: 1, stdout: JSON.stringify({ is_error: true, result: 'Your account has reached its usage limit.' }) },
    ] })
    expect(await runner.run({ ...message, model: 'unknown' })).toMatchObject({
      ok: false, text: expect.stringContaining('Available models: sonnet, opus, haiku'),
    })
    expect(await runner.run({ ...message })).toMatchObject({
      ok: false, text: 'Your account has reached its usage limit.',
    })
    expect(spawn).toHaveBeenCalledTimes(2)
  })
})
