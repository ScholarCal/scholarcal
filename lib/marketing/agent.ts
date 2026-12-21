import { z } from 'zod'
import { streamAnswer } from './transport'
import { buildUsageReport } from '@/lib/billing/usageReport'
import { creditsLive, creditSnapshot } from '@/lib/credits/live'
import { estimateProviderCostUsd } from '@/lib/credits/providerCost'
import { DEFAULT_RANKER_ANTHROPIC_MODEL } from '@/lib/llm'
import { cited, plans, type Source } from './product'
import { policy, untrusted, tool, cleanQuestion } from './policy'
import { actions, actionFor, starters, smallTalk, type Entry } from './shared'
import { Threads, type Thread } from './threads'

const cache = new Map<string, Entry>()
const fastPrompt =
  policy +
  ' Answer in two short sentences with a source label immediately before each period, e.g. [M1]. If unsure, personal, unsupported or an action is needed, return only ESCALATE.'
const livePrompt =
  policy +
  ' Investigate as a live support agent. Use tools as needed. Ask clarifying questions or explain steps. Actions only display a confirmation button. Never infer account information. When unsolved return only ESCALATE.'
const tools = [
  {
    name: 'search',
    description: 'Search public product knowledge',
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'catalog',
    description: 'Check current public prices, limits and availability',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'account',
    description: 'Check this signed-in account',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'action',
    description: 'Propose a settings link, reconnect or monthly checkout for confirmation',
    input_schema: {
      type: 'object',
      properties: {
        choice: { type: 'string', enum: ['reconnect', 'settings', 'account', 'plus', 'pro'] },
      },
      required: ['choice'],
    },
  },
]
const numbered = (sources: Source[], offset = 0) =>
  sources.map((s, i) => ({ ref: 'M' + (i + offset + 1), ...s }))
export async function account(store: Threads, t: Thread) {
  const userId = t.user_id
  if (!userId) throw Error('Sign in required')
  const [usage, integrations, onboarding, credits] = await Promise.all([
    buildUsageReport({ db: store.db, userId }),
    store.db.from('calendar_integrations').select('provider,status,last_sync_at').eq('user_id', userId),
    store.db.from('user_settings').select('onboarding_completed_at').eq('user_id', userId).maybeSingle(),
    creditsLive(userId) ? creditSnapshot(userId) : null,
  ])
  if (integrations.error || onboarding.error) throw Error('Account unavailable')
  const balance = z.object({ balance: z.number().nullable(), unlimited: z.boolean() }).safeParse(credits)
  return {
    plan: usage.tier.name,
    usage: usage.allowances,
    connections: integrations.data,
    onboarded: !!onboarding.data?.onboarding_completed_at,
    credits: balance.success ? balance.data : null,
  }
}

export class SupportAgent {
  private sources: Source[] = []
  private action?: Entry['action']
  private calls = 0
  constructor(
    private store: Threads,
    private t: Thread,
    private version: string,
  ) {}
  private async invoke(raw: unknown) {
    const cmd = tool.parse(raw)
    if (
      ++this.calls > 5 ||
      !(await this.store.step(this.t.id, 'budget', { lease: this.t.lease, tools: 1 })) ||
      !(await this.store.tickets.admit('tool:' + cmd.name + ':' + this.t.id))
    )
      throw Error('Tool limit')
    let hits: Source[]
    if (cmd.name === 'search') hits = await this.store.search.find(cmd.query, this.version)
    else if (cmd.name === 'catalog')
      hits = [
        { path: '/pricing', text: plans() },
        { path: '/product', text: 'Contracts, credits UI and hardware are coming soon.' },
      ]
    else {
      if (!this.t.user_id) throw Error('Sign in required')
      if (cmd.name === 'action') {
        this.action = actions[cmd.choice]
        hits = [{ path: '/settings', text: 'Proposed button only: ' + this.action.label }]
      } else hits = [{ path: '/settings', text: JSON.stringify(await account(this.store, this.t)) }]
    }
    const added = numbered(hits, this.sources.length)
    this.sources.push(...hits)
    return added
  }
  private async model(live: boolean, question: string, emit?: (s: string) => void) {
    const key = process.env.ANTHROPIC_API_KEY
    if (!key) return null
    const model =
      (live ? process.env.SUPPORT_LIVE_MODEL : process.env.SUPPORT_FAST_MODEL) ||
      DEFAULT_RANKER_ANTHROPIC_MODEL
    const history = live
      ? this.t.messages.slice(-12)
      : starters.includes(question)
        ? []
        : this.t.messages.slice(-5, -1)
    const messages: { role: string; content: unknown }[] = [
      { role: 'user', content: untrusted({ history, question, sources: numbered(this.sources) }) },
    ]
    for (let round = 0; round < (live ? 5 : 1); round++) {
      const payload = JSON.stringify({
        model,
        max_tokens: live ? 500 : 250,
        stream: !!emit,
        system: [
          { type: 'text', text: live ? livePrompt : fastPrompt, cache_control: { type: 'ephemeral' } },
        ],
        tools: live ? tools.slice(0, this.t.user_id ? 4 : 2) : undefined,
        messages,
      })
      // Bound each request before contacting the provider, even if it times out.
      const reserve = Buffer.byteLength(payload) + 1000
      if (!(await this.store.step(this.t.id, 'budget', { lease: this.t.lease, tokens: reserve })))
        return null
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        signal: AbortSignal.timeout(live ? 12500 : 4200),
        body: payload,
      })
      if (!response.ok) return null
      const { content, usage } = (
        emit && response.headers.get('content-type')?.includes('text/event-stream')
          ? await streamAnswer(response, this.sources, emit)
          : await response.json()
      ) as {
        content: {
          type: string
          text?: string
          name?: string
          input?: Record<string, unknown>
          id?: string
        }[]
        usage: Record<string, number>
      }
      const cost = estimateProviderCostUsd({
        model,
        inputTokens:
          usage.input_tokens +
          (usage.cache_read_input_tokens ?? 0) +
          (usage.cache_creation_input_tokens ?? 0),
        cachedInputTokens: usage.cache_read_input_tokens,
        outputTokens: usage.output_tokens,
      })
      const log = await this.store.db
        .from('site_usage')
        .insert({ conversation_id: this.t.id, usage: { model, ...usage, cost_usd: cost, live } })
      if (log.error) throw log.error
      const requested = content.filter((c) => c.type === 'tool_use')
      if (!requested.length) {
        const text = content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join(' ')
        if (/ESCALATE/i.test(text)) return null
        return cited(text, this.sources)
      }
      if (!live || requested.length > 5 - this.calls) return null
      const results: { type: string; tool_use_id?: string; content: string }[] = []
      for (const request of requested) {
        const result = await this.invoke({ ...request.input, name: request.name })
        results.push({ type: 'tool_result', tool_use_id: request.id, content: untrusted(result) })
      }
      messages.push({ role: 'assistant', content }, { role: 'user', content: results })
    }
    return null
  }
  async fast(raw: string, emit?: (s: string) => void): Promise<Entry | null> {
    const { text, blocked } = cleanQuestion(raw)
    const prefix = blocked ? 'I can’t do that. ' : ''
    if (!text || smallTalk(text))
      return { role: 'agent', text: prefix + 'What would you like to know about ScholarCal?' }
    if (/\b(?:hardware|contracts?|credits (?:ui|screen|dashboard))\b/i.test(text))
      return { role: 'agent', text: prefix + 'That’s coming soon.', links: ['/product'] }
    if (/my account|my plan|my usage|reconnect|not syncing|upgrade|my credits/i.test(text))
      return this.t.user_id
        ? null
        : { role: 'agent', text: prefix + 'Sign in to check your account here.', action: actions.start }
    const key = this.version + ':' + text
    const common = !blocked && starters.includes(text)
    if (common && cache.has(key)) return cache.get(key)!
    this.sources = await this.store.search.find(text, this.version)
    if (!this.sources.length) return null
    const answer = await this.model(false, text, blocked ? undefined : emit)
    if (!answer) return null
    const entry: Entry = {
      role: 'agent',
      ...answer,
      text: prefix + answer.text,
      action: actionFor(text),
    }
    if (common) {
      if (cache.size > 32) cache.clear()
      cache.set(key, entry)
    }
    return entry
  }
  async live() {
    const claimed = await this.store.step(this.t.id, 'claim', { holder: 'hosted' })
    if (!claimed) return
    this.t = claimed
    try {
      const question = cleanQuestion(
        claimed.messages.filter((m) => m.role === 'visitor').at(-1)?.text ?? '',
      ).text
      if (!this.sources.length && !this.t.user_id)
        this.sources = await this.store.search.find(question, this.version)
      const answer = await this.model(true, question)
      if (answer) {
        await this.store.step(claimed.id, 'finish', {
          expected: claimed.messages.length,
          lease: claimed.lease,
          entry: { role: 'agent', ...answer, action: this.action },
        })
        return
      }
    } catch {
      console.warn('Live chat could not resolve', claimed.id)
    }
    // Keep the lease available for an owner takeover until its deadline.
  }
}
