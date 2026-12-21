/** Chat-only device jobs (DEV-047). The companion supplies the settings and job signal. */
const OLLAMA_ORIGIN = 'http://127.0.0.1:11434'
const OPENROUTER_CHAT = 'https://openrouter.ai/api/v1/chat/completions'
const PROBE_REPLY = 'SCHOLARCAL_OK'
const PROBE_PROMPT = 'Reply with exactly SCHOLARCAL_OK and no other text.'
const PROBE_FAIL_MS = 60_000
const PROBE_FAIL_MAX_MS = 60 * 60_000
const PROBE_CACHE_MAX = 64
const { createHash } = require('node:crypto')
const RESPONSE_MAX_BYTES = 256 * 1024
const MODEL_ID = /^[a-z0-9][a-z0-9._:/-]{0,127}(?![\s\S])/i

function validModelId(value) {
  return typeof value === 'string' && MODEL_ID.test(value)
}

function usableKey(value) {
  return typeof value === 'string' && /^[\x21-\x7e]+(?![\s\S])/.test(value)
}

function localChatEndpoint(baseUrl, key) {
  if (typeof baseUrl !== 'string') return null
  try {
    const url = new URL(baseUrl)
    if (url.username || url.password || url.search || url.hash) return null
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && (url.protocol !== 'http:' || (key && !loopback))) return null
    url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions'
    return url.href
  } catch { return null }
}

class ResponseTooLarge extends Error {}

async function readProviderJson(response, signal) {
  signal?.throwIfAborted()
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing response body')
  const decoder = new TextDecoder()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  let bytes = 0
  let json = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return JSON.parse(json + decoder.decode())
      bytes += value.byteLength
      if (bytes > RESPONSE_MAX_BYTES) {
        cancel()
        throw new ResponseTooLarge()
      }
      json += decoder.decode(value, { stream: true })
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

function redact(text, keys) {
  // Strip the same controls as the runner before checking for echoed keys.
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  for (const key of keys.filter(usableKey).sort((a, b) => b.length - a.length)) {
    text = text.split(key).join('[redacted]')
  }
  return text
}

const failure = text => ({ ok: false, text })

async function withDeadline(ms, request) {
  const controller = new AbortController()
  let timer
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(null)
    }, ms)
  })
  try {
    return await Promise.race([request(controller.signal), deadline])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function ollamaTarget(model, digest) {
  const slot = digest ? 'ollama:digest:' + digest : 'ollama:name:' + model
  return { model, slot, endpoint: OLLAMA_ORIGIN + '/v1/chat/completions', key: null }
}

function localTarget(local) {
  if (!validModelId(local?.model) || (local.key != null && !usableKey(local.key))) return null
  const endpoint = localChatEndpoint(local.baseUrl, local.key)
  return endpoint ? { model: local.model, endpoint, key: local.key ?? null, slot: 'local' } : null
}

function probeKey({ slot, endpoint, model, key }) {
  return slot === 'local' ? createHash('sha256').update(JSON.stringify([endpoint, model, key])).digest('hex') : slot
}

class ChatRuntimes {
  constructor({ fetchImpl = fetch, readSettings = () => ({}), now = Date.now } = {}) {
    Object.assign(this, { fetchImpl, readSettings, now })
    this.probes = new Map()
  }

  discover() {
    this.scan ??= this.scanTargets().finally(() => { this.scan = null })
    return this.scan
  }

  async scanTargets() {
    const { local, openRouterKey } = this.readSettings()
    const found = usableKey(openRouterKey) ? ['openrouter'] : []
    const configured = localTarget(local)
    if (!configured) this.probes.delete('local')
    const tags = await withDeadline(800, async signal => {
      const res = await this.fetchImpl(OLLAMA_ORIGIN + '/api/tags', { redirect: 'error', signal })
      if (!res.ok) {
        void res.body?.cancel().catch(() => {})
        return null
      }
      return readProviderJson(res, signal)
    })
    const models = new Map()
    if (Array.isArray(tags?.models)) {
      for (const entry of tags.models.slice(0, 16)) {
        if (!validModelId(entry?.name)) continue
        const digest = typeof entry.digest === 'string' && entry.digest ? entry.digest : undefined
        models.set(entry.name, ollamaTarget(entry.name, digest))
      }
      this.ollamaModels = models
    }
    const targets = [...models.values(), ...(configured ? [configured] : [])]
    // Prefer new targets, then retry the oldest eligible failure.
    const candidates = [...(configured ? [configured] : []), ...models.values()].map(target => ({ target, retryAt: this.cachedProbe(target)?.retryAt ?? -Infinity }))
    candidates.sort((a, b) => a.retryAt - b.retryAt)
    const next = candidates.find(candidate => candidate.retryAt <= this.now())
    if (next) await this.probe(next.target)
    return found.concat(targets.filter(target => this.cachedProbe(target)?.passed)
      .map(target => (target.slot === 'local' ? 'local:' : 'ollama:') + target.model))
  }

  cachedProbe(target) {
    const entry = this.probes.get(target.slot)
    return entry?.id === probeKey(target) ? entry : undefined
  }

  probe(target, { force = false } = {}) {
    const cached = this.cachedProbe(target)
    if (cached && (cached.pending || (!force && cached.retryAt > this.now()))) return cached.result
    const entry = { id: probeKey(target), retryAt: Infinity, passed: false, pending: true, failures: cached?.failures ?? 0 }
    this.probes.delete(target.slot)
    entry.result = this.checkConformance(target).then(passed => {
      entry.pending = false
      entry.passed = passed
      if (entry.passed) entry.failures = 0
      else {
        const delay = Math.min(PROBE_FAIL_MS * 2 ** entry.failures, PROBE_FAIL_MAX_MS)
        entry.failures += 1
        entry.retryAt = this.now() + delay
      }
      return entry.passed
    })
    this.probes.set(target.slot, entry)
    if (this.probes.size > PROBE_CACHE_MAX) {
      const oldestOllama = [...this.probes.keys()].find(slot => slot !== 'local')
      this.probes.delete(oldestOllama)
    }
    return entry.result
  }

  async checkConformance({ endpoint, key, model }) {
    const result = await withDeadline(8_000, signal =>
      this.complete(endpoint, key, model, PROBE_PROMPT, signal, [], 32)
    )
    return result?.ok === true && result.text.trim() === PROBE_REPLY
  }

  testLocal(local) {
    const target = localTarget(local)
    if (!target) return false
    const configured = localTarget(this.readSettings().local)
    if (configured && probeKey(configured) === probeKey(target)) return this.probe(target, { force: true })
    return this.checkConformance(target)
  }

  handles(runtime) {
    return typeof runtime === 'string' && (runtime === 'openrouter' || runtime.startsWith('ollama:') || runtime.startsWith('local:'))
  }

  /** The same result and running-job contract used by the CLI adapters. */
  runJob(message, { running, timeoutMs, log, truncate }) {
    const { id, runtime } = message
    const controller = new AbortController()
    log({ event: 'start', id, runtime })
    return new Promise(resolve => {
      let done = false
      const finish = ({ ok, text }) => {
        if (done) return
        done = true
        clearTimeout(timer)
        running.delete(id)
        log({ event: 'end', id, ok })
        resolve({ ok, text: truncate(text) || 'The chat provider returned no text answer.', runtime })
      }
      const stop = text => {
        controller.abort()
        finish(failure(text))
      }
      const timer = timeoutMs > 0 ? setTimeout(() => {
        stop(`Stopped after ${Math.round(timeoutMs / 60_000)} minutes, the time limit for a job.`)
      }, timeoutMs) : undefined
      running.set(id, { abort: () => stop('The job was stopped on this computer.') })
      this.run(runtime, message, controller.signal).then(finish)
    })
  }

  async run(runtime, { body, model: requestedModel }, signal) {
    try {
      const { local, openRouterKey } = this.readSettings()
      if (runtime === 'openrouter') {
        const model = requestedModel
        if (!validModelId(model)) return failure('Choose a valid OpenRouter model for this message.')
        if (!usableKey(openRouterKey)) return failure('OpenRouter needs an API key on this computer.')
        return await this.complete(OPENROUTER_CHAT, openRouterKey, model, body, signal, [openRouterKey, local?.key])
      }

      if (!this.handles(runtime)) return failure('This chat target is unavailable on this computer.')
      const selected = runtime.slice(runtime.indexOf(':') + 1)
      const model = requestedModel === undefined ? selected : requestedModel
      if (!validModelId(model) || model !== selected) {
        return failure('The message model must match the chat target.')
      }
      const target = runtime.startsWith('ollama:')
        ? this.ollamaModels?.get(model) ?? ollamaTarget(model)
        : localTarget(local)
      if (!target || target.model !== model) return failure('This local model needs valid settings on this computer.')
      if (!await this.probe(target)) return failure('This local model did not pass the ScholarCal conformance check.')
      signal?.throwIfAborted()
      return await this.complete(target.endpoint, target.key, model, body, signal, [openRouterKey, local?.key])
    } catch { return failure('The chat provider could not complete the request.') }
  }

  async complete(endpoint, key, model, body, signal, keys, maxTokens = 2048) {
    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: body }], stream: false, max_tokens: maxTokens }),
      })
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        return failure(`The chat provider refused the request (HTTP ${response.status}).`)
      }
      signal?.throwIfAborted()
      const data = await readProviderJson(response, signal)
      const answer = data?.choices?.[0]?.message?.content
      if (typeof answer !== 'string' || !answer.trim()) return failure('The chat provider returned no text answer.')
      return { ok: true, text: redact(answer, keys) }
    } catch (error) {
      if (error instanceof ResponseTooLarge) return failure('The chat provider response was too large.')
      if (signal?.aborted) return failure('The chat provider request was stopped.')
      return failure('The chat provider could not complete the request.')
    }
  }
}

module.exports = { ChatRuntimes, OLLAMA_ORIGIN, readProviderJson, validModelId, localTarget, usableKey }
