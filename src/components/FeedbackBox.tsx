'use client'

import { useFormTrap } from '@/components/FormTrap'
import { useEffect, useState, useRef } from 'react'
import { Bug, Lightbulb, MessagesSquare, ArrowLeft, ArrowRight, Paperclip } from 'lucide-react'

type Summary = { ref: string; subject: string; status: string; kind: string; priority?: string }
type Thread = Summary & {
  messages: { author: string; body: string; attachment?: string; created_at: string }[]
  diagnostics?: unknown
  triage?: unknown
}
type Tab = 'bug' | 'suggestion' | 'tickets' | 'queue'
type Result = {
  tickets?: Summary[]
  ticket?: Thread
  dev: boolean
  signedIn: boolean
  ref?: string
  error?: string
}

async function request(form: FormData, headers: Record<string, string> = {}): Promise<Result> {
  const response = await fetch('/api/support', {
    method: 'POST',
    headers: { 'x-support': '1', ...headers },
    body: form,
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Please try again.')
  return result
}

const field =
  'w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50'
const primary = 'rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-50'
const tabs = [
  ['bug', 'Report a bug', Bug],
  ['suggestion', 'Suggest something', Lightbulb],
  ['tickets', 'My tickets', MessagesSquare],
  ['queue', 'Agent queue', MessagesSquare],
] as const

export function FeedbackBox() {
  const [tab, setTab] = useState<Tab>('bug')
  const [result, setResult] = useState<Result>()
  const trap = useFormTrap(result?.signedIn === false)
  const [ref, setRef] = useState('')
  const [filter, setFilter] = useState('')
  const [kind, setKind] = useState('')
  const [offset, setOffset] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [filename, setFilename] = useState('')
  const container = useRef<HTMLElement>(null)
  const queue = tab === 'queue'
  const writing = tab === 'bug' || tab === 'suggestion'

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('ticket')
    if (id && /^SC-[A-Z0-9]{6}$/.test(id)) {
      setTab('tickets')
      setRef(id)
      container.current?.scrollIntoView()
    }
  }, [])
  useEffect(() => {
    let active = true
    const form = new FormData()
    form.set('action', 'read')
    if (queue) {
      form.set('queue', 'true')
      if (filter) form.set('status', filter)
      if (kind) form.set('kind', kind)
    }
    if (ref) form.set('ref', ref)
    form.set('offset', String(offset))
    setError('')
    setResult((previous) => previous && { dev: previous.dev, signedIn: previous.signedIn })
    request(form)
      .then((data) => {
        if (active) setResult(data)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [tab, queue, ref, filter, kind, offset, refresh])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const input = new FormData(form)
    input.delete('entry_marker')
    input.set('action', writing ? 'create' : 'reply')
    if (writing) {
      input.set('kind', tab)
      input.set('route', window.location.pathname)
      if (!input.get('email')) input.delete('email')
      if (!filename) input.delete('image')
    } else input.set('ref', ref)
    setBusy(true)
    setError('')
    try {
      const saved = await request(input, trap.headers())
      form.reset()
      setFilename('')
      setTab('tickets')
      setRef(saved.ref!)
      setRefresh((n) => n + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please retry.')
    } finally {
      setBusy(false)
    }
  }
  const ticket = result?.ticket
  return (
    <section
      ref={container}
      id="feedback"
      className="scroll-mt-24 rounded-2xl border bg-card p-4 text-sm text-card-foreground shadow-sm sm:p-6"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">Feedback</h2>
        {!writing && (
          <button
            type="button"
            className="text-xs font-medium text-primary"
            onClick={() => setRefresh((n) => n + 1)}
          >
            Refresh
          </button>
        )}
      </div>
      <div className="my-4 flex flex-wrap gap-1 rounded-xl bg-muted/60 p-1">
        {tabs.map(([value, label, Icon]) =>
          value === 'queue' && !result?.dev ? null : (
            <button
              type="button"
              aria-pressed={tab === value}
              disabled={busy}
              key={value}
              className={
                'flex grow items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium ' +
                (tab === value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground')
              }
              onClick={() => {
                setTab(value)
                setRef('')
                setOffset(0)
                setFilename('')
              }}
            >
              <Icon size={15} />
              {label}
            </button>
          )
        )}
      </div>
      {error && (
        <p role="alert" className="mb-3 text-destructive">
          {error}{' '}
          <button type="button" className="underline" onClick={() => setRefresh((n) => n + 1)}>
            Refresh
          </button>
        </p>
      )}
      {writing ? (
        <form key={tab} onSubmit={submit} className="space-y-3">
          {trap.field}
          <label className="block space-y-1.5 font-medium">
            <span>{tab === 'bug' ? 'What happened?' : 'What would make ScholarCal better?'}</span>
            <textarea
              required
              name="body"
              maxLength={4000}
              rows={3}
              className={field + ' block font-normal'}
              placeholder={
                tab === 'bug' ? 'What did you expect to see?' : 'Describe your idea and how you’d use it.'
              }
            />
          </label>
          {tab === 'bug' && (
            <>
              <input
                name="steps"
                required
                maxLength={1800}
                aria-label="Steps to reproduce"
                placeholder="Steps to reproduce"
                className={field}
              />
              <label className="flex w-fit cursor-pointer items-center gap-1.5 text-xs font-medium text-primary focus-within:ring-2">
                <Paperclip size={14} />
                <span className="break-all">
                  {filename || 'Attach a screenshot · PNG or JPG up to 2 MiB'}
                </span>
                <input
                  type="file"
                  name="image"
                  accept="image/jpeg,image/png"
                  className="sr-only"
                  onChange={(e) => setFilename(e.target.files?.[0]?.name ?? '')}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                Includes app version, page path and browser. Remove sensitive details before sharing.
              </p>
            </>
          )}
          {!result?.signedIn && (
            <input
              name="email"
              type="email"
              maxLength={254}
              aria-label="Email (optional)"
              placeholder="Email (optional)"
              className={field}
            />
          )}
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              Agent replies appear in My tickets
              {result?.signedIn ? '.' : ' on this browser for up to 30 days.'}
            </p>
            <button disabled={busy} className={primary + ' flex shrink-0 items-center gap-2'}>
              {busy ? 'Sending…' : 'Send'}
              <ArrowRight size={14} />
            </button>
          </div>
        </form>
      ) : ref ? (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setRef('')}
            className="flex items-center gap-2 text-xs text-muted-foreground"
          >
            <ArrowLeft size={14} /> All tickets
          </button>
          {ticket ? (
            <>
              <p className="font-semibold">
                {ticket.ref} · {ticket.status.replaceAll('_', ' ')}
              </p>
              {queue && (
                <pre className="whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs">
                  {JSON.stringify({ diagnostics: ticket.diagnostics, triage: ticket.triage }, null, 2)}
                </pre>
              )}
              {ticket.messages.map((m, i) => (
                <div
                  key={i}
                  className={'rounded-xl p-3 ' + (m.author === 'agent' ? 'bg-primary/10' : 'bg-muted/70')}
                >
                  <p className="mb-1 text-xs text-muted-foreground">
                    {m.author === 'agent' ? 'ScholarCal agent' : queue ? m.author : 'You'} ·{' '}
                    {new Date(m.created_at).toLocaleString()}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  {m.attachment && (
                    <a
                      href={m.attachment}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary underline"
                    >
                      Open screenshot
                    </a>
                  )}
                </div>
              ))}
              {!queue && ticket.status !== 'closed' && (
                <form onSubmit={submit} className="flex items-end gap-2">
                  {trap.field}
                  <textarea
                    name="body"
                    required
                    aria-label="Reply"
                    placeholder="Reply to this ticket"
                    maxLength={4000}
                    rows={2}
                    className={field}
                  />
                  <button className={primary} disabled={busy}>
                    Reply
                  </button>
                </form>
              )}
            </>
          ) : (
            !error && <p role="status">{result?.ticket === null ? 'Ticket unavailable.' : 'Loading…'}</p>
          )}
        </div>
      ) : (
        <>
          {queue && (
            <div className="mb-2 flex gap-2">
              <select
                className={field}
                aria-label="Status"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value)
                  setOffset(0)
                }}
              >
                <option value="">All statuses</option>
                {['open', 'in_progress', 'waiting_on_user', 'resolved', 'closed'].map((v) => (
                  <option key={v} value={v}>
                    {v.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
              <select
                className={field}
                aria-label="Kind"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value)
                  setOffset(0)
                }}
              >
                <option value="">All types</option>
                {['question', 'bug', 'suggestion', 'account'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </div>
          )}
          {result?.tickets?.map((t) => (
            <button
              key={t.ref}
              type="button"
              onClick={() => setRef(t.ref)}
              className="flex w-full items-center gap-3 border-b py-3 text-left hover:text-primary"
            >
              <span className="min-w-0 grow truncate">
                <span className="block text-xs text-muted-foreground">
                  {t.ref} · {t.kind} {t.priority}
                </span>
                {t.subject}
              </span>
              <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-xs">
                {t.status.replaceAll('_', ' ')}
              </span>
            </button>
          ))}
          {!error && !result?.tickets?.length && (
            <p className="py-5 text-center text-muted-foreground">
              {result?.tickets ? 'No tickets here yet.' : 'Loading…'}
            </p>
          )}
          <div className="flex justify-between pt-2 text-xs text-primary">
            {!!offset && (
              <button type="button" onClick={() => setOffset(offset - 25)}>
                Previous
              </button>
            )}
            {result?.tickets?.length === 25 && (
              <button type="button" onClick={() => setOffset(offset + 25)}>
                Next
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
