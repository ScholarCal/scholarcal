import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { Offer } from '@/lib/contracts/offer'
import { websiteOffer } from '@/lib/contracts/websiteOffer'

type Props = {
  pairs: { id: string; peer: string; peer_id: string }[]
  busy: boolean
  start?: boolean
  send: (offer: Offer) => Promise<boolean>
}

export function WebsiteComposer({ pairs, busy, start = false, send }: Props) {
  const [open, setOpen] = useState(start)
  const [sent, setSent] = useState(false)
  const pending = useRef<Offer | null>(null)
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
          Ask for a website
        </Button>
        {sent && <p role="status">Website request sent.</p>}
      </>
    )
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const peer = String(data.get('peer'))
        const brief = String(data.get('brief'))
        const reward = String(data.get('reward'))
        if (!brief.trim() || !pairs.some((p) => p.peer_id === peer)) return
        pending.current = websiteOffer(peer, brief, reward, pending.current)
        if (await send(pending.current)) {
          pending.current = null
          setOpen(false)
          setSent(true)
        }
      }}
    >
      <fieldset disabled={busy} className="contract-detail">
        <h3>Ask for a website</h3>
        {!pairs.length ? (
          <p>Connect with a contact to request a website.</p>
        ) : (
          <>
            <label>
              Contact
              <select name="peer" required defaultValue="">
                <option value="" disabled>
                  Choose a contact
                </option>
                {pairs.map((p) => (
                  <option key={p.id} value={p.peer_id}>
                    {p.peer} · {p.peer_id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Website brief
              <textarea
                name="brief"
                rows={4}
                required
                onChange={(event) => {
                  const field = event.currentTarget
                  field.setCustomValidity(field.value.trim() ? '' : 'Enter a website brief.')
                }}
                maxLength={4000}
                placeholder="Describe the audience, content and look you want."
              />
            </label>
            <label>
              Reward credits (optional, display only)
              <input name="reward" type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} />
            </label>
            <p className="text-sm">No spending, sending mail or deleting. Ask before going outside scope.</p>
            <button className="primary" type="submit">
              Send
            </button>
          </>
        )}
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
