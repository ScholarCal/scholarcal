import React, { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { taskOffer } from '../../../lib/contracts/offer'
import { units, type TestnetOffers } from '../../../lib/contracts/settlement/reward'

export function TestnetComposer({
  config,
  pairs,
  busy,
  send,
}: {
  config: TestnetOffers
  pairs: { peer: string; peer_id: string }[]
  busy: boolean
  send: (body: Record<string, unknown>) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [sent, setSent] = useState(false)
  const [amount, setAmount] = useState('2')
  const pending = useRef<{ key: string; id: string } | null>(null)
  const value = units(amount)
  if (!open)
    return (
      <>
        <Button
          disabled={busy}
          onClick={() => {
            setSent(false)
            setOpen(true)
          }}
        >
          Offer a testnet task
        </Button>
        {sent && <p role="status">Testnet task sent. Fund it after your contact accepts.</p>}
      </>
    )
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const peer = String(data.get('peer'))
        const task = String(data.get('task')),
          deliverable = String(data.get('deliverable'))
        if (!value || !config.peers.includes(peer) || !task.trim() || !deliverable.trim()) return
        const offer = taskOffer(peer, {
          task,
          deliverable,
          reward_credits: null,
          return_method: data.get('method') === 'link' ? 'link' : 'report_text',
        })
        const key = JSON.stringify([peer, offer.terms, value, config.board, config.token])
        if (pending.current?.key !== key) pending.current = { key, id: offer.contract_request_id }
        const request_id = pending.current.id
        const reward = {
          amount: value,
          chain_id: 84532,
          token: config.token,
          board: config.board,
          request_id,
        }
        if (await send({ ...offer, contract_request_id: request_id, terms: { ...offer.terms, reward } })) {
          pending.current = null
          setOpen(false)
          setSent(true)
        }
      }}
    >
      <fieldset className="contract-detail" disabled={busy}>
        <h3>Offer a task · TESTNET</h3>
        <p>
          Base Sepolia test USDC has no real value. Both owners need a linked Ethereum wallet in Settings.
        </p>
        <label>
          Contact
          <select name="peer" required defaultValue="">
            <option value="" disabled>
              Choose a contact
            </option>
            {pairs
              .filter((p) => config.peers.includes(p.peer_id))
              .map((p) => (
                <option key={p.peer_id} value={p.peer_id}>
                  {p.peer} · {p.peer_id.slice(0, 8)}
                </option>
              ))}
          </select>
        </label>
        <label>
          Task
          <textarea required name="task" maxLength={4000} rows={3} />
        </label>
        <label>
          Deliverable
          <textarea required name="deliverable" maxLength={4000} />
        </label>
        <label>
          Return as
          <select name="method">
            <option value="report_text">Report</option>
            <option value="link">Link</option>
          </select>
        </label>
        <label>
          Reward in test USDC
          <input inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        {!value && <p role="alert">Enter a positive amount with at most six decimal places.</p>}
        <p>
          Wallet addresses, amounts and hashes become public. You pay gas with test ETH. Funding requires a
          separate wallet approval.
        </p>
        <p>
          No spending, sending mail or deleting. Ask before going outside scope. Study help and drafts for
          review are welcome. No exams or graded work for someone else.
        </p>
        <button type="submit" disabled={!value} className="primary">
          Send task offer
        </button>
        <button
          type="button"
          onClick={() => {
            pending.current = null
            setOpen(false)
          }}
        >
          Cancel
        </button>
      </fieldset>
    </form>
  )
}
