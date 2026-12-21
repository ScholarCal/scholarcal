'use client'

import { Input } from '@/components/ui/input'
import { parseBirthday } from '@/lib/calendar/birthdayEvents'

/** Nobody is 150, and a birthday in the future is a typo. */
export const EARLIEST_BIRTHDAY = '1900-01-01'

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

/** Empty is fine (the field is optional); anything else must be a real past date. */
export function birthdayInputState(value: string): 'empty' | 'valid' | 'invalid' {
  if (!value) return 'empty'
  return parseBirthday(value) && value <= todayIso() && value >= EARLIEST_BIRTHDAY ? 'valid' : 'invalid'
}

/**
 * A date field plus the "contacts can see it" switch, shared by the intro's
 * first screen, the Getting started checklist and Settings → General.
 */
export function BirthdayFields({
  id,
  birthday,
  share,
  onBirthday,
  onShare,
  label = 'Birthday',
  optional = false,
}: {
  id: string
  birthday: string
  share: boolean
  onBirthday: (value: string) => void
  onShare: (value: boolean) => void
  label?: string
  optional?: boolean
}) {
  return (
    <div>
      <label className="block text-sm font-medium" htmlFor={id}>
        {label}
        {optional ? <span className="ml-1 font-normal text-muted-foreground">(optional)</span> : null}
      </label>
      <Input
        id={id}
        type="date"
        className="mt-1.5"
        value={birthday}
        min={EARLIEST_BIRTHDAY}
        max={todayIso()}
        onChange={(event) => onBirthday(event.target.value)}
      />
      <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        <input type="checkbox" checked={share} onChange={(event) => onShare(event.target.checked)} />
        Show it to my accepted ScholarCal contacts
      </label>
    </div>
  )
}
