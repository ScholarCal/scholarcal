'use client'

import { useEffect, useRef, useState } from 'react'
import { replyText } from '../../../lib/devices/replyText'

type Request = <T>(path: string, init?: RequestInit) => Promise<T>
type Job = { id: string; runtime: string | null; name: string; status: string; created_at: string }
type Detail = { id: string; body: string; reply: string | null }

async function webRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json' }, cache: 'no-store' })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Could not reach ScholarCal.')
  return data
}

export function AgentNote({ request = webRequest, jobId }: { request?: Request; jobId?: string }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const mutation = useRef<string | null>(null)
  async function save() {
    if (!note.trim() || busy) return
    setBusy(true)
    setStatus('')
    try {
      mutation.current ??= crypto.randomUUID()
      await request('/api/devices/jobs', { method: 'POST', body: JSON.stringify({ note, jobId, mutationId: mutation.current }) })
      mutation.current = null
      setNote('')
      setStatus(jobId ? 'Saved for the next turn in this thread.' : 'Saved to Notes for your agents.')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not save. Try again.')
    } finally { setBusy(false) }
  }
  return <div style={{ display: 'grid', gap: 8, marginBlock: 12 }}>
    <label style={{ display: 'grid', gap: 6 }}>
      <strong>Note for agents</strong>
      <small>{jobId ? 'For the next turn in this thread. Saving won’t start a job.' : 'General note for your connected agents. Manage it in Notes.'}</small>
      <textarea rows={3} maxLength={8000} disabled={busy} value={note} placeholder="What should your agents know?"
        style={{ width: '100%', fontSize: 16, color: 'inherit', background: 'transparent', border: '1px solid currentColor', padding: 10, borderRadius: 10 }}
        onChange={event => { mutation.current = null; setNote(event.target.value); setStatus('') }} />
    </label>
    <button type="button" className="button primary rounded-lg bg-primary text-primary-foreground px-4 py-2 disabled:opacity-50"
      disabled={busy || !note.trim()} onClick={() => void save()}>{busy ? 'Saving…' : 'Save note'}</button>
    <small role="status">{status}</small>
  </div>
}

export function AgentJobs({ request = webRequest, onOpen }: { request?: Request; onOpen?: (id: string) => void }) {
  const [jobs, setJobs] = useState<Job[]>([])
  const [selected, setSelected] = useState<string>()
  const [job, setJob] = useState<Detail>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    const load = async () => {
      if (selected) {
        const data = await request<{ message: Detail }>(`/api/devices/messages/${encodeURIComponent(selected)}`)
        if (active) setJob(data.message)
      } else {
        const data = await request<{ jobs: Job[] }>('/api/devices/jobs')
        if (active) setJobs(data.jobs)
      }
    }
    void load().catch(() => { if (active) setError('Could not load agent jobs.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [selected, request, refresh])

  return <section style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <h2 className="text-lg font-semibold">Agent jobs</h2>
    {selected && <button type="button" onClick={() => { setSelected(undefined); setJob(undefined) }}>← All jobs</button>}
    <div hidden={!!selected}><AgentNote request={request} /></div>
    {loading ? <p role="status">Loading…</p> : error ? <p role="alert">{error} <button type="button" onClick={() => setRefresh(n => n + 1)}>Retry</button></p>
      : selected && job ? <>
        <h3>Job details</h3>
        <p style={{ whiteSpace: 'pre-wrap' }}>{job.reply ? replyText(job.reply) || job.reply : 'No reply yet.'}</p>
        <details><summary>You asked</summary><p style={{ whiteSpace: 'pre-wrap' }}>{job.body}</p></details>
        <AgentNote key={job.id} request={request} jobId={job.id} />
      </> : !jobs.length ? <p>No jobs yet.</p> : <div style={{ maxHeight: '45vh', overflowY: 'auto' }}>
        {jobs.map(item => <button key={item.id} type="button" className="setting-row setting-button"
          style={{ display: 'grid', textAlign: 'left', width: '100%', paddingBlock: 12, borderTop: '1px solid var(--line, #8884)' }}
          onClick={() => onOpen ? onOpen(item.id) : setSelected(item.id)}>
          <strong>{item.runtime || 'Agent'} on {item.name} · {item.status}</strong>
          <small>{new Date(item.created_at).toLocaleString()}</small>
        </button>)}
      </div>}
  </section>
}
