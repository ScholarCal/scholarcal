import { Button } from '@/components/ui/button'
import type { Slot } from '@/lib/scheduling/clashChoices'

export function ClashCard({ description, choice, slot, disabled, onConfirm, onReschedule }: {
  description: string
  choice?: boolean
  slot?: Slot
  disabled?: boolean
  onConfirm: () => void
  onReschedule: () => void
}) {
  return (
    <div className="space-y-2 rounded border p-2">
      <p>{description}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={disabled} aria-pressed={choice === false}
          variant={choice === false ? 'default' : 'outline'}
          onClick={() => onConfirm()}>Confirm</Button>
        <Button size="sm" disabled={disabled} aria-pressed={choice === true}
          variant={choice ? 'default' : 'outline'}
          onClick={() => onReschedule()}>
          Reschedule{slot && ` ? ${slot.date} ${slot.start_time}?${slot.end_time}`}
        </Button>
      </div>
    </div>
  )
}
