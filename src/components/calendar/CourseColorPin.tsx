'use client'

import { useState } from 'react'
import { Check, Loader2, Palette } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { courseKeyFromTitle } from '@/lib/calendar/eventColors'

/**
 * "Apply this colour to the whole course."
 *
 * A class is dozens of rows — a term of one course is roughly forty-five
 * meetings — so recolouring it one event at a time is not a real option. This
 * pins the colour to the course instead, which also covers Canvas, Google, and
 * Microsoft courses whose events are derived at read time and have no row to
 * write a colour onto.
 *
 * Renders nothing when the event is not coursework, rather than offering an
 * action that would have nothing to apply to.
 */
export function CourseColorPin({
  courseKey,
  title,
  color,
  disabled = false,
  onPinned,
}: {
  /** Preferred when the source has a real course code. */
  courseKey?: string | null
  /** Fallback for uploaded schedules, which only carry a title. */
  title?: string | null
  color: string
  disabled?: boolean
  onPinned?: (courseKey: string, color: string) => void
}) {
  const [saving, setSaving] = useState(false)
  const [pinnedColor, setPinnedColor] = useState<string | null>(null)

  const resolvedKey = courseKey?.trim() || courseKeyFromTitle(title)
  if (!resolvedKey) return null

  const alreadyPinned = pinnedColor === color

  const pin = async () => {
    setSaving(true)
    try {
      const response = await fetch('/api/calendar/course-colors', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ course_key: resolvedKey, color }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error ?? 'Could not save the course colour')

      setPinnedColor(color)
      onPinned?.(resolvedKey, color)
      toast({
        title: `${resolvedKey} recoloured`,
        description: 'Every event in this course now uses this colour.',
      })
    } catch (error) {
      toast({
        title: 'Could not apply the colour',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 w-full justify-start text-xs"
      disabled={disabled || saving || alreadyPinned}
      onClick={() => void pin()}
    >
      {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
        : alreadyPinned ? <Check className="mr-1.5 h-3.5 w-3.5" />
          : <Palette className="mr-1.5 h-3.5 w-3.5" />}
      {alreadyPinned ? `All ${resolvedKey} events updated` : `Apply to all ${resolvedKey} events`}
    </Button>
  )
}
