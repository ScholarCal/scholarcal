'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { APPROVAL_POLL_MS } from '@/lib/approvals/approvalClient'
import { ContractDetail, type Detail } from './ContractDetail'

type Inbox = {
  contracts: Array<{
    id: string
    revision: number
    state: string
    waiting: boolean
    task: string
    peer: string
    sent: boolean
  }>
  pairs: Array<{ id: string; peer: string; peer_id: string; granted: boolean }>
}
async function get<T>(path: string): Promise<T> {
  const r = await fetch('/api/contracts/' + path, { cache: 'no-store' })
  if (!r.ok) throw new Error('Could not load contracts.')
  return r.json()
}

export function ContractInbox({ user }: { user: string }) {
  const [data, setData] = useState<Inbox>({ contracts: [], pairs: [] })
  const [open, setOpen] = useState(false),
    [id, select] = useState(''),
    [detail, setDetail] = useState<Detail>()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const seq = useRef(0)
  const link = useSearchParams()?.get('contract')
  const shown = useRef(new Set<string>())
  const refresh = useCallback(async () => {
    const n = ++seq.current
    if (document.hidden) return
    try {
      const next = await get<Inbox>('inbox')
      if (n !== seq.current) return
      setData(next)
      if (id && open) {
        const d = await get<Detail>(id)
        if (n === seq.current) setDetail(d)
      }
    } catch {
      if (n === seq.current) setError('Could not refresh contracts. Try again.')
    }
  }, [id, open])
  useEffect(() => {
    if (link && /^[a-f0-9-]{36}$/i.test(link)) {
      select(link)
      setOpen(true)
    }
  }, [link])
  useEffect(() => {
    // Like approvals, bring each new decision forward once per window.
    // Closing the dialog leaves it available in the inbox.
    const next = data.contracts.find((c) => c.waiting && !shown.current.has(c.id + ':' + c.revision))
    if (!next || document.hidden || (open && id !== next.id)) return
    shown.current.add(next.id + ':' + next.revision)
    if (!open) {
      select(next.id)
      setDetail(undefined)
      setError('')
      setOpen(true)
    }
  }, [data, open, id])
  useEffect(() => {
    void refresh()
    const timer = setInterval(refresh, APPROVAL_POLL_MS)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      seq.current++
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [refresh])
  const waiting = data.contracts.filter((c) => c.waiting)
  const row = data.contracts.find((c) => c.id === id)
  async function write(path: string, body: Record<string, unknown>) {
    setBusy(true)
    setError('')
    try {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!r.ok)
        setError(
          r.status === 409
            ? 'Contract changed. Review the latest terms.'
            : (await r.json()).code || 'Action failed.'
        )
      else if (id) {
        select('')
        setDetail(undefined)
      }
      await refresh()
    } catch {
      setError('Check your connection and refresh before retrying.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        variant={waiting.length ? 'default' : 'outline'}
        size="sm"
        className="fixed bottom-20 right-5 z-40 shadow-md"
        onClick={() => {
          setError('')
          setOpen(true)
        }}
      >
        Contracts{waiting.length ? ' · ' + waiting.length + ' waiting' : ''}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!busy) {
            setOpen(v)
            select('')
            setDetail(undefined)
            setError('')
          }
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-auto [overflow-wrap:anywhere] grid-cols-[minmax(0,1fr)]">
          <DialogTitle>{id ? row?.peer || 'Task contract' : 'Task contracts'}</DialogTitle>
          <DialogDescription>
            {id ? (row?.sent ? 'Sent' : 'Received') : 'Pending decisions, active work and recent updates'}
          </DialogDescription>
          {error && (
            <p role="alert">
              {error}{' '}
              <button
                onClick={() => {
                  setError('')
                  void refresh()
                }}
              >
                Refresh
              </button>
            </p>
          )}
          {id ? (
            <>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  select('')
                  setError('')
                }}
              >
                All contracts
              </Button>
              {detail?.id === id && (!row || row.revision === detail.revision) ? (
                <ContractDetail key={id + detail.revision} c={detail} user={user} write={write} busy={busy} />
              ) : (
                <p>Loading terms…</p>
              )}
            </>
          ) : (
            <>
              <div>
                {!data.contracts.length && <p>No contracts yet.</p>}
                {[...waiting, ...data.contracts.filter((c) => !c.waiting)].map((c) => (
                  <button
                    key={c.id}
                    className="block w-full text-left text-sm border-b py-3 hover:bg-muted"
                    onClick={() => {
                      setError('')
                      select(c.id)
                      setDetail(undefined)
                    }}
                  >
                    <strong>{c.peer}</strong> · {c.sent ? 'Sent' : 'Received'} · {c.state.replaceAll('_', ' ')}{' '}
                    {c.waiting && <mark>Review</mark>}
                    <br />
                    {c.task}
                  </button>
                ))}
              </div>
              <details>
                <summary className="cursor-pointer font-medium">Contact permissions</summary>
                <p className="text-sm my-2">
                  Allow a contact to offer tasks. Each offer still needs your approval. Revoking cancels
                  unanswered offers. Accepted work continues.
                </p>
                {!data.pairs.length && <p>Connect with a contact to allow offers.</p>}
                {data.pairs.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 py-2">
                    <span>
                      {p.peer} · {p.peer_id.slice(0, 8)}
                    </span>
                    <Button
                      disabled={busy}
                      variant="outline"
                      onClick={() =>
                        void write('/api/contracts/delegate-scope', {
                          pair_id: p.id,
                          granted: !p.granted,
                          contract_request_id: crypto.randomUUID(),
                        })
                      }
                    >
                      {p.granted ? 'Revoke delegation' : 'Allow task offers'}
                    </Button>
                  </div>
                ))}
              </details>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
