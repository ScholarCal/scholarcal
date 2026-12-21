/**
 * DEV-041: the result of a job on one of the owner's machines, opened from its
 * "finished / failed / timed out" push.
 *
 * Kept free of Capacitor and React imports so the rules can be tested in node.
 */

export type AgentJob = {
  id: string
  to: { device_id: string; name: string }
  body: string
  runtime: string | null
  status: 'queued' | 'delivered' | 'answered' | 'failed' | 'expired'
  reply: string | null
  created_at: string
  answered_at: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const AGENT_LABEL: Record<string, string> = { codex: 'Codex', 'claude-code': 'Claude Code' }

export function isAgentJobId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}

/** The sheet's heading: who did it, where, and how it ended. */
export function agentJobHeadline(job: Pick<AgentJob, 'runtime' | 'to' | 'status'>): string {
  const agent = (job.runtime && AGENT_LABEL[job.runtime]) || 'Your agent'
  const where = `${agent} on ${job.to.name}`
  switch (job.status) {
    case 'answered': return `${where} finished`
    case 'failed': return `${where} failed`
    case 'expired': return `${where} timed out`
    default: return `${where} is still working`
  }
}

type Request = <T>(path: string, init?: RequestInit) => Promise<T>

export async function loadAgentJob(request: Request, id: string): Promise<AgentJob> {
  if (!isAgentJobId(id)) throw new Error('That job link is not valid.')
  const { message } = await request<{ message: AgentJob }>(`/api/devices/messages/${encodeURIComponent(id)}`)
  return message
}
