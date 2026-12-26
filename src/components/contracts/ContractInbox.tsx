'use client'

import { TestnetComposer } from './TestnetComposer'
import { EscrowPanel } from './EscrowPanel'
import type { TestnetOffers } from '@/lib/contracts/settlement/reward'
import { PrintComposer } from './PrintComposer'
import { PrintMaterials } from './PrintMaterials'
import type { PrintProfile, PrintProfiles } from '@/lib/contracts/printProfile'
import { WebsiteComposer } from './WebsiteComposer'
import { offerError } from '@/lib/contracts/websiteOffer'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { APPROVAL_POLL_MS } from '@/lib/approvals/approvalClient'
import { ContractDetail, type Detail } from './ContractDetail'
import { ContractNavContext, waitingFirst, type ContractRow, type ContractView } from './ContractsNav'

type Inbox = {
  testnet?: TestnetOffers
  contracts: ContractRow[]
  pairs: Array<{ id: string; peer: string; peer_id: string; granted: boolean }>
}
async function get<T>(path: string): Promise<T> {
  const r = await fetch('/api/contracts/' + path, { cache: 'no-store' })
  if (!r.ok) throw new Error('Could not load contracts.')
  return r.json()
}

export function ContractInbox({ user, sidebarOpen }: { user: string; sidebarOpen: boolean }) {
  const [data, setData] = useState<Inbox>({ contracts: [], pairs: [] })
  const [open, setOpen] = useState(false),
    [id, select] = useState(''),
    [detail, setDetail] = useState<Detail>()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [panel, setPanel] = useState<ContractView['panel']>()
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [prints, setPrints] = useState<PrintProfiles>()
  const { setNav } = useContext(ContractNavContext)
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
      setStatus('ready')
      if (id && open) {
        const d = await get<Detail>(id)
        if (n === seq.current) setDetail(d)
      }
    } catch {
      if (n === seq.current) {
        setStatus('failed')
        setError('Could not refresh contracts. Try again.')
      }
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
  const show = useCallback((view: ContractView = {}) => {
    select(view.id ?? '')
    setDetail(undefined)
    setPanel(view.panel)
    setError('')
    setOpen(true)
  }, [])
  useEffect(() => {
    setNav({ contracts: data.contracts, status, open: show })
  }, [data, status, show, setNav])
  useEffect(() => {
    if (!open) return
    let live = true
    // Optional: without it the print form offers common materials.
    get<PrintProfiles>('print-profile')
      .then((next) => live && setPrints(next))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [open])
  async function saveMaterials(profile: PrintProfile) {
    try {
      const r = await fetch('/api/contracts/print-profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      })
      return r.ok
    } catch {
      return false
    }
  }
  // Signing out unmounts the inbox, so its rows must leave the sidebar too.
  useEffect(() => () => setNav(null), [setNav])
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
          path === '/api/contracts' && !body.draft_id
            ? offerError((await r.json()).code)
            : r.status === 409
            ? 'Contract changed. Review the latest terms.'
            : (await r.json()).code || 'Action failed.'
        )
      else if (id && !(body.decision === 'received' && detail?.versions[detail.current_version - 1].terms.reward)) {
        select('')
        setDetail(undefined)
      }
      await refresh()
      return r.ok
    } catch {
      setError('Check your connection and refresh before retrying.')
      return false
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {/* Contracts live in the sidebar. With it closed, a waiting decision still needs a way in. */}
      {!sidebarOpen && waiting.length > 0 && (
        <Button size="sm" className="fixed bottom-20 right-5 z-40 shadow-md" onClick={() => show()}>
          Contracts · {waiting.length} waiting
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!busy) {
            setOpen(v)
            select('')
            setDetail(undefined)
            setPanel(undefined)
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
                <ContractDetail
                  key={id + detail.revision}
                  c={detail}
                  user={user}
                  write={async (path, body) => {
                    await write(path, body)
                  }}
                  busy={busy}
                >
                  {['accepted', 'in_progress', 'delivered', 'accepted_delivery', 'cancelled'].includes(detail.state) &&
                    <EscrowPanel detail={detail} user={user} />}
                </ContractDetail>
              ) : (
                <p>Loading terms…</p>
              )}
            </>
          ) : (
            <>
              {data.testnet && (
                <TestnetComposer config={data.testnet} pairs={data.pairs} busy={busy}
                  send={(offer) => write('/api/contracts', offer)} />
              )}
              <WebsiteComposer
                start={panel === 'website'}
                busy={busy}
                pairs={data.pairs}
                send={(offer) => write('/api/contracts', offer)}
              />
              <PrintComposer
                start={panel === 'print'}
                stock={prints?.contacts}
                busy={busy}
                pairs={data.pairs}
                send={(offer) => write('/api/contracts', offer)}
              />
              <div>
                {!data.contracts.length && <p>No contracts yet.</p>}
                {waitingFirst(data.contracts).map((c) => (
                  <button
                    key={c.id}
                    className="block w-full text-left text-sm border-b py-3 hover:bg-muted"
                    onClick={() => {
                      setError('')
                      select(c.id)
                      setDetail(undefined)
                    }}
                  >
                    <strong>{c.peer}</strong> · {c.sent ? 'Sent' : 'Received'} ·{' '}
                    {c.state.replaceAll('_', ' ')} {c.waiting && <mark>Review</mark>}
                    <br />
                    {c.task}
                  </button>
                ))}
              </div>
              {prints && (
                <details>
                  <summary className="cursor-pointer font-medium">My 3D print materials</summary>
                  <PrintMaterials profile={prints.own} save={saveMaterials} />
                </details>
              )}
              <details open={panel === 'permissions'}>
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
