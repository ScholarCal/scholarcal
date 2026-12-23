import { z } from 'zod'
import { streamAnswer } from './transport'
import { buildUsageReport } from '@/lib/billing/usageReport'
import { creditsLive, creditSnapshot } from '@/lib/credits/live'
import { estimateProviderCostUsd, usageFromChatCompletion } from '@/lib/credits/providerCost'
import { buildChatCompletionModelParams, readOpenAIErrorDiagnostic } from '@/lib/llm'
import { isAiAllowed } from '@/lib/privacy/aiConsent'
import { cited, plans, type Source } from './product'
import { policy, untrusted, tool, cleanQuestion } from './policy'
import { actions, actionFor, smallTalk, type Entry } from './shared'
import { starterAnswer } from './starterAnswers'
import { Threads, type Thread } from './threads'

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
const chatTools = tools.map(({ input_schema, ...rest }) => ({
  type: 'function',
  function: { ...rest, parameters: input_schema },
}))
type ToolCall = { id: string; function: { name: string; arguments: string } }
export type Completion = {
  choices: { message: { content: string | null; tool_calls?: ToolCall[] } }[]
  usage?: Record<string, unknown>
}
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
    const key = process.env.OPENAI_API_KEY?.trim()
    if (!key) return null
    const base = process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1'
    // Tools need reasoning off on this model family, which is the default here.
    const params = buildChatCompletionModelParams({
      model: live ? process.env.SUPPORT_LIVE_MODEL : process.env.SUPPORT_FAST_MODEL,
    })
    const history = live ? this.t.messages.slice(-12) : this.t.messages.slice(-5, -1)
    const messages: Record<string, unknown>[] = [
      { role: 'system', content: live ? livePrompt : fastPrompt },
      { role: 'user', content: untrusted({ history, question, sources: numbered(this.sources) }) },
    ]
    for (let round = 0; round < (live ? 5 : 1); round++) {
      const payload = JSON.stringify({
        ...params,
        max_completion_tokens: live ? 500 : 250,
        ...(emit && { stream: true, stream_options: { include_usage: true } }),
        tools: live ? chatTools.slice(0, this.t.user_id ? 4 : 2) : undefined,
        messages,
      })
      // Bound each request before contacting the provider, even if it times out.
      const reserve = Buffer.byteLength(payload) + 1000
      if (!(await this.store.step(this.t.id, 'budget', { lease: this.t.lease, tokens: reserve })))
        return null
      const response = await fetch(base.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(live ? 12500 : 4200),
        body: payload,
      })
      if (!response.ok) {
        // Without this a provider outage looks the same as a question we can't answer.
        console.warn('site.model', await readOpenAIErrorDiagnostic(response))
        return null
      }
      const completion: Completion =
        emit && response.headers.get('content-type')?.includes('text/event-stream')
          ? await streamAnswer(response, this.sources, emit)
          : await response.json()
      const cost = estimateProviderCostUsd(usageFromChatCompletion(completion, params.model))
      const log = await this.store.db.from('site_usage').insert({
        conversation_id: this.t.id,
        usage: { model: params.model, ...completion.usage, cost_usd: cost, live },
      })
      if (log.error) throw log.error
      const { content, tool_calls: requested = [] } = completion.choices[0].message
      if (!requested.length) {
        const text = content ?? ''
        if (/ESCALATE/i.test(text)) return null
        return cited(text, this.sources)
      }
      if (!live || requested.length > 5 - this.calls) return null
      messages.push({ role: 'assistant', content, tool_calls: requested })
      for (const { id, function: request } of requested) {
        const result = await this.invoke({ ...JSON.parse(request.arguments || '{}'), name: request.name })
        messages.push({ role: 'tool', tool_call_id: id, content: untrusted(result) })
      }
    }
    return null
  }
  // SEC-018: with AI features off, a member's question goes to a person instead.
  private async aiOff() {
    return !!this.t.user_id && !(await isAiAllowed(this.t.user_id))
  }
  async fast(raw: string, emit?: (s: string) => void): Promise<Entry | null> {
    const { text, blocked } = cleanQuestion(raw)
    const prefix = blocked ? 'I can’t do that. ' : ''
    if (!text || smallTalk(text))
      return { role: 'agent', text: prefix + 'What would you like to know about ScholarCal?' }
    const prepared = blocked ? null : starterAnswer(text, !!this.t.user_id)
    if (prepared) return prepared
    if (/\b(?:hardware|contracts?|credits (?:ui|screen|dashboard))\b/i.test(text))
      return { role: 'agent', text: prefix + 'That’s coming soon.', links: ['/product'] }
    if (/my account|my plan|my usage|reconnect|not syncing|upgrade|my credits/i.test(text))
      return this.t.user_id
        ? null
        : { role: 'agent', text: prefix + 'Sign in to check your account here.', action: actions.start }
    if (await this.aiOff()) return null
    this.sources = await this.store.search.find(text, this.version)
    if (!this.sources.length) return null
    const answer = await this.model(false, text, blocked ? undefined : emit)
    if (!answer) return null
    return { role: 'agent', ...answer, text: prefix + answer.text, action: actionFor(text) }
  }
  async live() {
    if (await this.aiOff()) return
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
