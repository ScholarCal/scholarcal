import React, { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { Offer } from '@/lib/contracts/offer'
import type { PrintProfiles } from '@/lib/contracts/printProfile'
import {
  BUILD_MM,
  COMMON_MATERIALS,
  fits,
  printOffer,
  readModel,
  safeLink,
  scaled,
  solidGrams,
  type Model,
  type PrintSpec,
} from '@/lib/contracts/print'

type Props = {
  pairs: { id: string; peer: string; peer_id: string }[]
  stock?: PrintProfiles['contacts']
  busy: boolean
  start?: boolean
  send: (offer: Offer) => Promise<boolean>
}

export function PrintComposer({ pairs, stock = [], busy, start = false, send }: Props) {
  const [open, setOpen] = useState(start)
  const [sent, setSent] = useState(false)
  const [model, setModel] = useState<Model | null>(null)
  const [problem, setProblem] = useState('')
  const [checking, setChecking] = useState(false)
  const [material, setMaterial] = useState<PrintSpec['material']>('PLA')
  const [scale, setScale] = useState(100)
  const [quantity, setQuantity] = useState(1)
  const [peer, setPeer] = useState('')
  const pending = useRef<Offer | null>(null)
  const latest = useRef(0)
  function reset(done: boolean) {
    latest.current++
    pending.current = null
    setModel(null)
    setProblem('')
    setChecking(false)
    setMaterial('PLA')
    setScale(100)
    setQuantity(1)
    setPeer('')
    setSent(done)
    setOpen(false)
  }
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
          Ask for a 3D print
        </Button>
        {sent && <p role="status">Print request sent.</p>}
      </>
    )
  const size = model && scaled(model.size, scale)
  const listed = stock.find((s) => s.user_id === peer)
  const materials: readonly PrintSpec['material'][] = listed?.materials ?? COMMON_MATERIALS
  // Stock can arrive or change after a choice was made, so never send one the contact doesn't list.
  const chosen = materials.includes(material) ? material : materials[0]
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const text = (name: string) => String(data.get(name) ?? '').trim()
        const link = safeLink(text('link'))
        if (!link) return setProblem('Enter a link that starts with https://.')
        if (!model || !size || !pairs.some((p) => p.peer_id === text('peer'))) return
        try {
          pending.current = printOffer(
            text('peer'),
            [text('name'), text('notes')].filter(Boolean).join('\n\n'),
            {
              material: chosen,
              color: text('color'),
              quantity,
              size,
              scale,
              bytes: model.bytes,
              sha256: model.sha256,
              link,
            },
            text('reward'),
            pending.current
          )
        } catch (error) {
          return setProblem((error as Error).message)
        }
        setProblem('')
        if (await send(pending.current)) reset(true)
      }}
    >
      <fieldset disabled={busy} className="contract-detail">
        <h3>Ask for a 3D print</h3>
        {!pairs.length ? (
          <p>Connect with a contact to request a 3D print.</p>
        ) : (
          <>
            <label>
              Contact
              <select name="peer" required value={peer} onChange={(e) => setPeer(e.target.value)}>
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
              What are you printing?
              <input name="name" required maxLength={100} placeholder="Phone stand" />
            </label>
            <label>
              Model file (STL, up to 20 MB)
              <input
                type="file"
                accept=".stl"
                required
                onChange={async (event) => {
                  const file = event.currentTarget.files?.[0]
                  const n = ++latest.current
                  setModel(null)
                  setProblem('')
                  setChecking(!!file)
                  if (!file) return
                  try {
                    const next = await readModel(file)
                    if (n === latest.current) setModel(next)
                  } catch (error) {
                    if (n === latest.current) setProblem((error as Error).message)
                  } finally {
                    if (n === latest.current) setChecking(false)
                  }
                }}
              />
            </label>
            <p className="text-sm">
              Your file is measured in this browser and is not uploaded. Add a link where your contact can
              download the same file, such as Google Drive or Dropbox.
            </p>
            <label>
              Link to the same file
              <input
                name="link"
                type="url"
                required
                maxLength={2000}
                placeholder="https://"
                onChange={() => setProblem('')}
              />
            </label>
            <label>
              Material
              <select value={chosen} onChange={(e) => setMaterial(e.target.value as PrintSpec['material'])}>
                {materials.map((m) => (
                  <option key={m} value={m}>
                    {m === 'TPU' ? 'TPU (flexible, ask first)' : m}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Color
              <input name="color" required maxLength={48} placeholder="Black" />
            </label>
            {listed && (
              <p className="text-sm">
                These are the materials your contact keeps in stock.
                {listed.color_days > 0 &&
                  ` A special color can add about ${listed.color_days} business ${
                    listed.color_days === 1 ? 'day' : 'days'
                  }.`}
              </p>
            )}
            <label>
              Copies
              <input
                type="number"
                required
                min={1}
                max={5}
                step={1}
                value={quantity || ''}
                onChange={(e) => setQuantity(Number(e.target.value))}
              />
            </label>
            <label>
              Scale %
              <input
                type="number"
                required
                min={10}
                max={400}
                step={1}
                value={scale || ''}
                onChange={(e) => setScale(Number(e.target.value))}
              />
            </label>
            {checking && <p role="status">Measuring the model…</p>}
            {model && size && (
              <p role="status">
                Each copy is {size.join(' × ')} mm.{' '}
                {fits(size)
                  ? `Fits a ${BUILD_MM} mm printer.`
                  : `Too big for one piece on a ${BUILD_MM} mm printer. Lower the scale, or ask about printing it in parts.`}{' '}
                {model.volumeMm3 === null
                  ? 'The model has gaps and may need repair before printing.'
                  : `About ${Math.max(
                      1,
                      Math.round(solidGrams(model.volumeMm3, { material: chosen, quantity, scale }))
                    )} g in total if solid. Most prints use less.`}
              </p>
            )}
            <label>
              Notes (optional)
              <textarea
                name="notes"
                rows={3}
                maxLength={2000}
                placeholder="Strength, finish, or when you need it."
              />
            </label>
            <label>
              Reward credits (optional, display only)
              <input name="reward" type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} />
            </label>
            <p className="text-sm">
              Don’t include a street address. Contracts are kept as a record, so arrange pickup or shipping
              with your contact directly.
            </p>
            {problem && <p role="alert">{problem}</p>}
            <button className="primary" type="submit" disabled={!model}>
              Send
            </button>
          </>
        )}
        <button type="button" onClick={() => reset(false)}>
          Cancel
        </button>
      </fieldset>
    </form>
  )
}
