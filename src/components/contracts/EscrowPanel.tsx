import React, { useEffect, useState } from 'react'
import type { EscrowAction } from '../../../lib/contracts/settlement/wallet'
import type { EscrowView } from '../../../lib/contracts/settlement/view'
import type { Detail } from './ContractDetail'

const labels: Record<EscrowAction, string> = {
  fund: 'Fund escrow (testnet)',
  deliver: 'Deliver on-chain',
  release: 'Release payment',
  receipt: 'Record receipt',
  dispute: 'Dispute',
  autoRelease: 'Release after 72 hours',
}
const status: Record<EscrowView['status'], string> = {
  unfunded: 'Unfunded',
  pending: 'Pending',
  funded: 'Funded',
  delivered: 'Delivered',
  paid: 'Paid',
  refunded: 'Refunded',
  reverted: 'Funding reverted',
  mismatch: 'Mismatch. Check the signed terms, linked wallets and transaction before proceeding.',
  wallets_required: 'Both owners need one linked Ethereum wallet in Settings → Profile.',
}

export function EscrowSummary({
  view,
  busy,
  run,
}: {
  view: EscrowView
  busy: boolean
  run: (action: EscrowAction) => void
}) {
  return (
    <>
      <p role="status">
        Escrow · {view.unreviewed ? 'Paid - unreviewed' : status[view.status]}
        {view.jobId && ' · Job #' + view.jobId}
      </p>
      {view.fundingTx && (
        <details>
          <summary>Funding transaction</summary>
          <code>{view.fundingTx}</code>
        </details>
      )}
      {view.actions.includes('fund') && (
        <p>
          Approve the exact test amount, then fund the job for <code>{view.input?.assignee}</code>. Cancelling
          this task cannot refund an undelivered job.
        </p>
      )}
      {view.actions.includes('deliver') && (
        <p>Claim the job if needed, then publish the hash of your delivery report.</p>
      )}
      {view.status === 'delivered' && (
        <p>
          {view.due
            ? 'The 72-hour review window has ended. Anyone can release.'
            : view.received
            ? 'Receipt recorded. Anyone can release after 72 hours.'
            : 'Recording receipt starts a 72-hour review window. After that, anyone can release the payment.'}
        </p>
      )}
      {view.reviewEndsAt && !view.due && <p>Review ends {new Date(view.reviewEndsAt).toLocaleString()}.</p>}
      {view.actions.includes('dispute') && (
        <p>
          Dispute refunds the sender.{' '}
          {view.actions.includes('release')
            ? 'Releasing pays the recipient and records receipt first if needed.'
            : 'Confirm delivery in ScholarCal to enable release.'}
        </p>
      )}
      {view.actions.map((action) => (
        <button type="button" key={action} disabled={busy} onClick={() => run(action)}>
          {labels[action]}
        </button>
      ))}
    </>
  )
}

export function EscrowPanel({ detail, user }: { detail: Detail; user: string }) {
  const [view, setView] = useState<EscrowView | null>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [hash, setHash] = useState('')
  const url = '/api/contracts/' + detail.id + '/escrow'
  async function request<T>(body?: object): Promise<T> {
    const response = await fetch(
      url,
      body
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }
        : { cache: 'no-store' }
    )
    if (!response.ok) throw Error('Escrow unavailable')
    return response.json()
  }

  // The inbox already refreshes detail on focus and while open.
  useEffect(() => {
    if (busy) return
    let active = true
    request<EscrowView>()
      .then((next) => {
        if (active) setView(next)
      })
      .catch(() => {
        if (active) setView(null)
      })
    return () => {
      active = false
    }
  }, [detail, refresh, busy])

  async function record(reservation: string, tx: string) {
    setHash(tx)
    const result = await request<{ saved?: boolean }>({ action: 'submitted', reservation, tx })
    if (!result.saved) throw Error('Could not record transaction')
    setHash('')
  }

  async function run(action: EscrowAction) {
    if (busy || !view?.actions.includes(action) || !view.input) return
    const input = view.input
    const { requester, assignee } = input
    const reward = detail.versions[detail.current_version - 1]
    if (
      input.terms !== '0x' + reward.terms_hash ||
      input.amount !== reward.terms.reward?.amount ||
      input.board !== reward.terms.reward.board ||
      input.token !== reward.terms.reward.token ||
      input.account !== (user === detail.sender_user_id ? requester : assignee)
    ) {
      setMessage('Mismatch. Refresh the signed agreement.')
      return
    }
    setBusy(true)
    setMessage('Check each Base Sepolia prompt in your wallet.')
    let reservation = ''
    try {
      const { executeEscrow } = await import('../../../lib/contracts/settlement/wallet')
      await executeEscrow(
        action,
        input,
        async (tx) => {
          if (action === 'fund') await record(reservation, tx)
        },
        async (final) => {
          const latest = await request<EscrowView>()
          if (!latest.actions.includes(action) || JSON.stringify(latest.input) !== JSON.stringify(input))
            throw Error('Escrow changed')
          if (action === 'fund' && final) {
            const result = await request<{ reservation?: string }>({
              action: 'reserve',
              revision: detail.revision,
              requester,
              assignee,
            })
            if (!result.reservation) throw Error('Could not reserve funding')
            reservation = result.reservation
          }
        },
        async () => {
          await request({ action: 'rejected', reservation })
        }
      )
      setMessage('Transaction submitted. Wait for finalized status before signing again.')
    } catch {
      setMessage(
        'Could not confirm the action. Check your wallet activity and linked account before retrying. An earlier approval may still be active.'
      )
    } finally {
      setView(undefined)
      setBusy(false)
    }
  }

  return (
    <div>
      {view ? (
        <EscrowSummary busy={busy} view={view} run={run} />
      ) : (
        !busy && <p>{view === null ? 'Escrow status unavailable.' : 'Checking escrow…'}</p>
      )}
      {message && <p role="status">{message}</p>}
      {view?.reservation && (
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            try {
              await record(view.reservation!, hash)
              setMessage('Checking funding transaction.')
            } catch {
              setMessage('Could not save the hash. Check the funding transaction and retry.')
            } finally {
              setBusy(false)
            }
          }}
        >
          <label>
            Funding is reserved. If already sent, enter the JobBoard request transaction hash from your
            wallet.
            <input
              value={hash}
              onChange={(e) => setHash(e.target.value)}
              required
              pattern="0x[0-9a-fA-F]{64}"
            />
          </label>
          <button disabled={busy}>Check funding transaction</button>
        </form>
      )}
      {!busy && (
        <button
          type="button"
          onClick={() => {
            setMessage('')
            setRefresh((n) => n + 1)
          }}
        >
          Refresh escrow
        </button>
      )}
    </div>
  )
}
