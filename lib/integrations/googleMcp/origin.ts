import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Who is driving a call to Google right now (SEC-015, SEC-014).
 *
 * Google's Workspace rules treat a call as agent access when an AI model
 * decided to make it. ScholarCal makes the same Calendar and Gmail calls for
 * both kinds of work: a person pressing a button, and Ask ScholarCal or an
 * automation acting on a model's decision. Only the second kind has to go
 * through Google's MCP servers, and only the second kind may not send an email
 * without the owner's click.
 *
 * The entry points that run on a model's decision mark themselves with
 * `runAsAgent`. Everything else runs as the owner by default, so a code path
 * nobody marked keeps today's behaviour. `runAsOwner` ends an agent scope for
 * a step the owner confirmed with a click inside an agent run.
 */
export type AgentFeature =
  | 'ask_scholarcal'
  | 'workflow_auto_step'
  | 'automation'
  | 'agent_negotiation'
  | 'a2a_fallback'
  | 'public_api_agent'

type OriginState = { kind: 'agent'; feature: AgentFeature } | { kind: 'owner' }

const storage = new AsyncLocalStorage<OriginState>()

export function runAsAgent<T>(feature: AgentFeature, fn: () => Promise<T>): Promise<T> {
  return storage.run({ kind: 'agent', feature }, fn)
}

export function runAsOwner<T>(fn: () => Promise<T>): Promise<T> {
  return storage.run({ kind: 'owner' }, fn)
}

/** The agent feature driving the current call, or null when the owner is. */
export function currentAgentFeature(): AgentFeature | null {
  const state = storage.getStore()
  return state?.kind === 'agent' ? state.feature : null
}
