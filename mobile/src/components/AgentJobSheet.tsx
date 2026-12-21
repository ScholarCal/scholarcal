import { AgentNote } from '../../../src/components/agents/AgentJobs'
import { replyText } from '../../../lib/devices/replyText'
import { useEffect, useState } from 'react'
import { ModalSheet } from './ModalSheet'
import { apiJson } from '../lib/api'
import { agentJobHeadline, loadAgentJob, type AgentJob } from '../lib/agentJobs'

/**
 * DEV-041: a job's result, opened from its push. Shows what the owner
 * asked, and the answer (or error) the machine's agent gave. The answer was
 * written by an agent; it is shown as text, never acted on.
 */
export function AgentJobSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const [job, setJob] = useState<AgentJob | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setJob(null); setError(null)
    loadAgentJob(apiJson, id)
      .then((value) => { if (active) setJob(value) })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load this job.') })
    return () => { active = false }
  }, [id])

  return <ModalSheet onClose={onClose} labelledBy="agent-job-title">
    <h2 id="agent-job-title">{job ? agentJobHeadline(job) : 'Agent job'}</h2>
    {error ? <p className="danger-text" role="alert">{error}</p> : null}
    {!job && !error ? <p className="muted">Loading…</p> : null}
    {job ? <>
      <p className="muted">{job.status === 'failed' ? 'Error' : 'Answer'}</p>
      <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>{job.reply ? (replyText(job.reply) || job.reply) : (job.status === 'expired' ? 'No answer within 24 hours.' : 'No answer yet.')}</pre>
      {job.reply && <details><summary>Original reply</summary><pre className="approval-detail">{job.reply}</pre></details>}
      <AgentNote key={job.id} request={apiJson} jobId={job.id} />
      <details><summary>You asked</summary><pre className="approval-detail">{job.body}</pre></details>
    </> : null}
    <div className="sheet-actions"><button type="button" className="button secondary" onClick={onClose}>Close</button></div>
  </ModalSheet>
}
