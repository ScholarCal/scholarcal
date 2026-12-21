'use client'

import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type DelegationParams = {
  durationMinutes: number
  timeframeStart: string  // ISO date YYYY-MM-DD
  timeframeEnd: string    // ISO date YYYY-MM-DD
  urgency: 'low' | 'normal' | 'high'
  conferencing?: 'meet' | 'teams'
  message?: string
}

interface DelegationFormProps {
  value: DelegationParams
  onChange: (params: DelegationParams) => void
}

function getTimeframeRange(preset: string): { start: string; end: string } {
  const today = new Date()
  const fmt = (d: Date) => d.toISOString().slice(0, 10)

  switch (preset) {
    case 'this_week': {
      const dayOfWeek = today.getDay()
      const endOfWeek = new Date(today)
      endOfWeek.setDate(today.getDate() + (6 - dayOfWeek))
      return { start: fmt(today), end: fmt(endOfWeek) }
    }
    case 'next_week': {
      const dayOfWeek = today.getDay()
      const startOfNext = new Date(today)
      startOfNext.setDate(today.getDate() + (7 - dayOfWeek))
      const endOfNext = new Date(startOfNext)
      endOfNext.setDate(startOfNext.getDate() + 6)
      return { start: fmt(startOfNext), end: fmt(endOfNext) }
    }
    case 'next_2_weeks': {
      const end = new Date(today)
      end.setDate(today.getDate() + 14)
      return { start: fmt(today), end: fmt(end) }
    }
    default:
      return { start: fmt(today), end: fmt(today) }
  }
}

function detectPreset(start: string, end: string): string {
  const thisWeek = getTimeframeRange('this_week')
  const nextWeek = getTimeframeRange('next_week')
  const next2Weeks = getTimeframeRange('next_2_weeks')

  if (start === thisWeek.start && end === thisWeek.end) return 'this_week'
  if (start === nextWeek.start && end === nextWeek.end) return 'next_week'
  if (start === next2Weeks.start && end === next2Weeks.end) return 'next_2_weeks'
  return 'custom'
}

export function DelegationForm({ value, onChange }: DelegationFormProps) {
  const preset = detectPreset(value.timeframeStart, value.timeframeEnd)

  const update = (patch: Partial<DelegationParams>) => {
    onChange({ ...value, ...patch })
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Duration</Label>
          <Select
            value={String(value.durationMinutes)}
            onValueChange={(v) => update({ durationMinutes: Number(v) })}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="15">15 minutes</SelectItem>
              <SelectItem value="30">30 minutes</SelectItem>
              <SelectItem value="45">45 minutes</SelectItem>
              <SelectItem value="60">1 hour</SelectItem>
              <SelectItem value="90">1.5 hours</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label>Timeframe</Label>
          <Select
            value={preset}
            onValueChange={(v) => {
              if (v !== 'custom') {
                const range = getTimeframeRange(v)
                update({ timeframeStart: range.start, timeframeEnd: range.end })
              }
            }}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="this_week">This week</SelectItem>
              <SelectItem value="next_week">Next week</SelectItem>
              <SelectItem value="next_2_weeks">Next 2 weeks</SelectItem>
              <SelectItem value="custom">Custom range</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {preset === 'custom' && (
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>From</Label>
            <input
              type="date"
              value={value.timeframeStart}
              onChange={(e) => update({ timeframeStart: e.target.value })}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-2">
            <Label>To</Label>
            <input
              type="date"
              value={value.timeframeEnd}
              onChange={(e) => update({ timeframeEnd: e.target.value })}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Urgency</Label>
          <Select
            value={value.urgency}
            onValueChange={(v: 'low' | 'normal' | 'high') => update({ urgency: v })}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="low">Low</SelectItem>
              <SelectItem value="normal">Normal</SelectItem>
              <SelectItem value="high">High</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label>Conferencing</Label>
          <Select
            value={value.conferencing ?? 'none'}
            onValueChange={(v) => update({ conferencing: v === 'none' ? undefined : v as 'meet' | 'teams' })}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              <SelectItem value="meet">Google Meet</SelectItem>
              <SelectItem value="teams">Microsoft Teams</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <Label>Message (optional)</Label>
        <Textarea
          value={value.message ?? ''}
          onChange={(e) => update({ message: e.target.value || undefined })}
          placeholder="Any context for the agent..."
          rows={2}
        />
      </div>
    </div>
  )
}

export function getDefaultDelegationParams(): DelegationParams {
  const range = getTimeframeRange('next_week')
  return {
    durationMinutes: 30,
    timeframeStart: range.start,
    timeframeEnd: range.end,
    urgency: 'normal',
  }
}
