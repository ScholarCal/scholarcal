import React, { useState } from 'react'
import { Button } from '@/components/ui/button'
import { MATERIALS } from '@/lib/contracts/print'
import type { PrintProfile } from '@/lib/contracts/printProfile'

export function PrintMaterials({
  profile,
  save,
}: {
  profile: PrintProfile | null
  save: (profile: PrintProfile) => Promise<boolean>
}) {
  const [materials, setMaterials] = useState(profile?.materials ?? [])
  const [days, setDays] = useState(String(profile?.color_days ?? 3))
  const [status, setStatus] = useState<'' | 'saving' | 'saved' | 'failed'>('')
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault()
        setStatus('saving')
        setStatus((await save({ materials, color_days: Number(days) })) ? 'saved' : 'failed')
      }}
    >
      <fieldset disabled={status === 'saving'} className="contract-detail">
        <p className="text-sm">
          If you have a 3D printer, choose what you keep in stock. Only contacts you allow to offer tasks can
          see this.
        </p>
        {MATERIALS.map((m) => (
          <label key={m}>
            <input
              type="checkbox"
              checked={materials.includes(m)}
              onChange={(e) => {
                setStatus('')
                setMaterials(MATERIALS.filter((x) => (x === m ? e.target.checked : materials.includes(x))))
              }}
            />{' '}
            {m}
          </label>
        ))}
        <label>
          Extra business days for a special color
          <input
            type="number"
            required
            min={0}
            max={30}
            step={1}
            value={days}
            onChange={(e) => {
              setStatus('')
              setDays(e.target.value)
            }}
          />
        </label>
        <Button type="submit" variant="outline">
          Save materials
        </Button>
        {status === 'saved' && <p role="status">Materials saved.</p>}
        {status === 'failed' && <p role="alert">Could not save materials. Try again.</p>}
      </fieldset>
    </form>
  )
}
