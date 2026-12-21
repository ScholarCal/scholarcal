import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { ChatRuntimes } = load('./chat-runtimes.js')
const PROBE_REPLY = 'SCHOLARCAL_OK'
const local = { baseUrl: 'http://127.0.0.1:1234/v1', model: 'owner/model', key: 'test-local-key' }
const openRouterKey = 'test-openrouter-key'

function answer(content: unknown) {
  return Response.json({ choices: [{ message: { content } }] })
}

function setup(fetchImpl = vi.fn((_url: string, _request: RequestInit) => Promise.resolve(answer('Hello')))) {
  const runtimes = new ChatRuntimes({
    fetchImpl: (url: string, request: RequestInit) =>
      JSON.parse(String(request.body)).max_tokens === 32 ? Promise.resolve(answer(PROBE_REPLY)) : fetchImpl(url, request),
    readSettings: () => ({ local, openRouterKey }),
  })
  return { runtimes, fetchImpl }
}

describe('chat-only device message transport (DEV-047)', () => {
  it.each([
    ['ollama:llama3:8b', 'llama3:8b', 'http://127.0.0.1:11434/v1/chat/completions', 'llama3:8b', null],
    ['local:owner/model', 'owner/model', 'http://127.0.0.1:1234/v1/chat/completions', 'owner/model', local.key],
    ['openrouter', 'org/model:free', 'https://openrouter.ai/api/v1/chat/completions', 'org/model:free', openRouterKey],
  ])('sends a single user turn with provider-scoped credentials to %s', async (runtime, model, url, selected, key) => {
    const { runtimes, fetchImpl } = setup()
    const signal = new AbortController().signal
    const message = { body: '  Hello\n', model, endpoint: 'https://untrusted.invalid', key: 'ignored' }
    expect(await runtimes.run(runtime, message, signal)).toEqual({ ok: true, text: 'Hello' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [requestUrl, request] = fetchImpl.mock.calls[0]
    expect(requestUrl).toBe(url)
    expect(request).toMatchObject({ method: 'POST', redirect: 'error', signal })
    expect(new Headers(request.headers).get('Authorization')).toBe(key ? `Bearer ${key}` : null)
    expect(JSON.parse(String(request.body))).toEqual({
      model: selected, messages: [{ role: 'user', content: message.body }], stream: false, max_tokens: 2048,
    })
  })

  it.each([['ollama:llama3:8b', 'llama3:8b'], ['local:owner/model', 'owner/model']])(
    'derives the model from %s when omitted', async (runtime, expected) => {
      const { runtimes, fetchImpl } = setup()
      expect(await runtimes.run(runtime, { body: 'Hello' })).toEqual({ ok: true, text: 'Hello' })
      expect(JSON.parse(String(fetchImpl.mock.calls[0][1].body)).model).toBe(expected)
    },
  )

  it.each([
    ['openrouter', undefined], ['openrouter', 'model\n'], ['openrouter', 'a'.repeat(129)],
    ['openrouter', '--flag'], ['openrouter', 'mødel'], ['ollama:foo', 'another'],
    ['ollama:bad model', undefined], ['ollama:foo', null], ['local:other/model', undefined], ['local:owner/model', 'other/model'],
    ['local:https://untrusted.invalid', undefined],
  ])('refuses an invalid or unconfigured selection before requesting %s', async (runtime, model) => {
    const { runtimes, fetchImpl } = setup()
    expect(await runtimes.run(runtime, { body: 'Hello', model })).toMatchObject({ ok: false })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('returns fixed failure text for HTTP errors, transport errors and malformed answers', async () => {
    const { runtimes, fetchImpl } = setup()
    fetchImpl.mockResolvedValueOnce(new Response(openRouterKey, { status: 401 }))
      .mockRejectedValueOnce(new Error(openRouterKey))
      .mockResolvedValueOnce(answer({ tool_calls: [openRouterKey] }))
      .mockResolvedValueOnce(new Response(openRouterKey))
    const message = { body: 'Hello', model: 'org/model' }
    for (let i = 0; i < 4; i++) {
      const result = await runtimes.run('openrouter', message)
      expect(result.ok).toBe(false)
      expect(result.text).not.toContain(openRouterKey)
    }
  })

  it('redacts configured credentials from returned provider text', async () => {
    const { runtimes, fetchImpl } = setup()
    fetchImpl.mockResolvedValueOnce(answer(`Echo: ${openRouterKey}, ${local.key}`))
    expect(await runtimes.run('openrouter', { body: 'Hi', model: 'org/model' }))
      .toEqual({ ok: true, text: 'Echo: [redacted], [redacted]' })
  })

  it('redacts credentials even when provider text contains stripped control characters', async () => {
    const { runtimes, fetchImpl } = setup()
    const disguised = openRouterKey.replace('-', '-\u0001')
    fetchImpl.mockResolvedValueOnce(answer(disguised))
    expect(await runtimes.run('openrouter', { body: 'Hi', model: 'org/model' }))
      .toEqual({ ok: true, text: '[redacted]' })
  })

  it('bounds streamed bytes before decoding the reply', async () => {
    const { runtimes, fetchImpl } = setup()
    const cancel = vi.fn()
    const body = new ReadableStream({
      start(controller) {
        for (let i = 0; i < 5; i++) controller.enqueue(new Uint8Array(64 * 1024))
      },
      cancel,
    })
    fetchImpl.mockResolvedValueOnce(new Response(body))
    expect(await runtimes.run('ollama:model', { body: 'Hello', model: 'model' })).toEqual({
      ok: false, text: 'The chat provider response was too large.',
    })
    expect(cancel).toHaveBeenCalledOnce()
  })
})

describe('chat-only jobs through AgentRunner (DEV-047)', () => {
  const { AgentRunner } = load('./agent-runtimes.js')
  const message = { id: 'job', thread_id: 'thread', body: 'Hello', runtime: 'openrouter', model: 'org/model' }

  function runnerSetup(timeoutMs = 15 * 60_000) {
    const { runtimes, fetchImpl } = setup()
    const fs = { readFileSync: vi.fn(), appendFileSync: vi.fn(), writeFileSync: vi.fn() }
    const spawn = vi.fn()
    const admin = { jobEnv: vi.fn() }
    const runner = new AgentRunner({ fs, spawn, admin, profile: 'profile', timeoutMs, chatRuntimes: runtimes })
    return { runner, fetchImpl, fs, spawn, admin }
  }

  it('reports a capped answer without starting a process, invoking admin hooks or creating a native chat', async () => {
    const { runner, fetchImpl, fs, spawn, admin } = runnerSetup()
    fetchImpl.mockResolvedValueOnce(answer(`Echo ${openRouterKey}\n${'x'.repeat(4_100)}`))
    const result = await runner.run(message)
    expect(result).toMatchObject({ ok: true, runtime: 'openrouter' })
    expect(result.text).toContain('[Answer shortened by ScholarCal]')
    expect(result.text.length).toBeLessThanOrEqual(4_000)
    expect(result.text).not.toContain(openRouterKey)
    expect(runner.chat(message.id)).toBeNull()
    expect(spawn).not.toHaveBeenCalled()
    expect(admin.jobEnv).not.toHaveBeenCalled()
    expect(fs.writeFileSync).not.toHaveBeenCalled()
    expect(JSON.stringify(fs.appendFileSync.mock.calls)).not.toContain(openRouterKey)
  })

  it('reports provider failures without exposing credentials in the job result or log', async () => {
    const { runner, fetchImpl, fs } = runnerSetup()
    fetchImpl.mockRejectedValueOnce(new Error(openRouterKey))
    expect(await runner.run(message)).toEqual({
      ok: false, runtime: 'openrouter', text: 'The chat provider could not complete the request.',
    })
    expect(fs.appendFileSync).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(fs.appendFileSync.mock.calls)).not.toContain(openRouterKey)
  })

  it('stops a running chat job and aborts its request', async () => {
    const { runner, fetchImpl } = runnerSetup()
    fetchImpl.mockImplementationOnce(() => new Promise(() => {}))
    const pending = runner.run(message)
    expect(runner.busy).toBe(true)
    runner.stopAll()
    expect(await pending).toMatchObject({ ok: false, text: 'The job was stopped on this computer.' })
    expect(fetchImpl.mock.calls[0][1].signal?.aborted).toBe(true)
    expect(runner.busy).toBe(false)
  })

  it('reports the runner deadline and aborts even when the response body stalls', async () => {
    vi.useFakeTimers()
    try {
      const { runner, fetchImpl } = runnerSetup(60_000)
      const body = new ReadableStream({ start() {} })
      fetchImpl.mockResolvedValueOnce(new Response(body))
      const pending = runner.run(message)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await pending).toMatchObject({ ok: false, text: 'Stopped after 1 minutes, the time limit for a job.' })
      expect(fetchImpl.mock.calls[0][1].signal?.aborted).toBe(true)
      expect(runner.busy).toBe(false)
    } finally { vi.useRealTimers() }
  })
})

describe('local target conformance (DEV-010)', () => {
  it('keeps Ollama passes across scans and jobs until the reported digest changes', async () => {
    let now = 0
    let models = [{ name: 'first', digest: 'v1' }, { name: 'second' }]
    const probes: string[] = []
    const fetchImpl = vi.fn(async (url: string, request: RequestInit) => {
      if (url.endsWith('/api/tags')) return Response.json({ models })
      const body = JSON.parse(String(request.body))
      if (body.max_tokens === 32) probes.push(body.model)
      return answer(body.max_tokens === 32 ? PROBE_REPLY : 'Hello')
    })
    const runtimes = new ChatRuntimes({ fetchImpl, now: () => now })
    expect(await runtimes.discover()).toEqual(['ollama:first'])
    expect(await runtimes.discover()).toEqual(['ollama:first', 'ollama:second'])
    expect(probes).toEqual(['first', 'second'])
    now += 48 * 60 * 60_000
    expect(await runtimes.discover()).toEqual(['ollama:first', 'ollama:second'])
    expect(await runtimes.run('ollama:first', { body: 'Hi', model: 'first' })).toEqual({ ok: true, text: 'Hello' })
    expect(probes).toEqual(['first', 'second'])
    models = [{ name: 'first', digest: 'v2' }, { name: 'second' }]
    expect(await runtimes.discover()).toEqual(['ollama:first', 'ollama:second'])
    expect(probes).toEqual(['first', 'second', 'first'])
    models = [{ name: 'alias:latest', digest: 'v2' }, { name: 'second' }]
    expect(await runtimes.discover()).toEqual(['ollama:alias:latest', 'ollama:second'])
    expect(await runtimes.run('ollama:alias:latest', { body: 'Hi' })).toEqual({ ok: true, text: 'Hello' })
    expect(probes).toEqual(['first', 'second', 'first'])
  })

  it('backs off failures, probes at most one target per scan, and rechecks changed local settings', async () => {
    let now = 0
    let settings = { ...local }
    const probes: string[] = []
    const fetchImpl = vi.fn(async (url: string, request: RequestInit) => {
      if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'bad-model' }] })
      const body = JSON.parse(String(request.body))
      expect(body).toMatchObject({
        messages: [{ role: 'user', content: 'Reply with exactly SCHOLARCAL_OK and no other text.' }],
        stream: false, max_tokens: 32,
      })
      probes.push(body.model)
      return answer(body.model === 'bad-model' ? 'Extra text' : PROBE_REPLY)
    })
    const runtimes = new ChatRuntimes({ fetchImpl, readSettings: () => ({ local: settings, openRouterKey }), now: () => now })
    expect(await runtimes.discover()).toEqual(['openrouter', 'local:owner/model'])
    expect(probes).toEqual(['owner/model'])
    await runtimes.discover()
    await runtimes.discover()
    expect(probes).toEqual(['owner/model', 'bad-model'])
    now += 60_000
    await runtimes.discover()
    now += 60_000
    await runtimes.discover()
    expect(probes).toEqual(['owner/model', 'bad-model', 'bad-model'])
    now += 60_000
    await runtimes.discover()
    expect(probes).toEqual(['owner/model', 'bad-model', 'bad-model', 'bad-model'])
    for (const change of [{ key: 'rotated' }, { baseUrl: 'https://example.test/v1' }, { model: 'new/model' }]) {
      settings = { ...settings, ...change }
      expect(await runtimes.discover()).toEqual(['openrouter', 'local:' + settings.model])
    }
    expect(probes.slice(4)).toEqual(['owner/model', 'owner/model', 'new/model'])
  })

  it('shares concurrent probes and bounds a stalled provider', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = vi.fn((_url: string, _request: RequestInit) => new Promise<Response>(() => {}))
      const runtimes = new ChatRuntimes({ fetchImpl, readSettings: () => ({ local }) })
      const first = runtimes.run('local:owner/model', { body: 'First', model: local.model })
      const next = runtimes.run('local:owner/model', { body: 'Next', model: local.model })
      await vi.advanceTimersByTimeAsync(8_000)
      expect(await first).toMatchObject({ ok: false, text: expect.stringContaining('conformance') })
      expect(await next).toMatchObject({ ok: false })
      expect(fetchImpl).toHaveBeenCalledOnce()
      expect(fetchImpl.mock.calls[0][1].signal?.aborted).toBe(true)
    } finally { vi.useRealTimers() }
  })
})
