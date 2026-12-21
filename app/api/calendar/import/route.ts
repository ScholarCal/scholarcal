import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { commitEvent } from '@/lib/scheduling/commitEvent'

export const dynamic = 'force-dynamic'

/**
 * POST /api/calendar/import
 *
 * Accepts an .ics file body (text/calendar or multipart/form-data),
 * parses VEVENTs, and creates events via commitEvent().
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  let icsText: string

  const contentType = request.headers.get('content-type') ?? ''
  if (contentType.includes('multipart/form-data')) {
    const formData = await request.formData()
    const file = formData.get('file')
    if (!file || !(file instanceof Blob)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }
    icsText = await file.text()
  } else {
    icsText = await request.text()
  }

  if (!icsText.includes('BEGIN:VCALENDAR')) {
    return NextResponse.json({ error: 'Invalid iCal format' }, { status: 400 })
  }

  const vevents = parseVEvents(icsText)
  if (vevents.length === 0) {
    return NextResponse.json({ error: 'No events found in file' }, { status: 400 })
  }

  const results: { title: string; success: boolean; error?: string }[] = []

  for (const vevent of vevents) {
    try {
      const result = await commitEvent(supabase, {
        userId: user.id,
        title: vevent.title,
        description: vevent.description ?? null,
        location: vevent.location ?? null,
        start_time: vevent.start_time,
        end_time: vevent.end_time,
        source: 'ical_import',
        force: true, // skip conflict check for imports
      })

      results.push({
        title: vevent.title,
        success: result.success,
        error: result.success ? undefined : (result as any).error,
      })
    } catch (err) {
      results.push({
        title: vevent.title,
        success: false,
        error: err instanceof Error ? err.message : 'Unknown error',
      })
    }
  }

  const imported = results.filter(r => r.success).length
  const failed = results.filter(r => !r.success).length

  return NextResponse.json({
    imported,
    failed,
    total: vevents.length,
    results,
  }, { status: imported > 0 ? 201 : 400 })
}

interface ParsedVEvent {
  title: string
  description?: string
  location?: string
  start_time: string
  end_time: string
}

function parseVEvents(ics: string): ParsedVEvent[] {
  const events: ParsedVEvent[] = []

  // Unfold continuation lines (RFC 5545 §3.1)
  const unfolded = ics.replace(/\r?\n[ \t]/g, '')
  const lines = unfolded.split(/\r?\n/)

  let inEvent = false
  let current: Partial<ParsedVEvent> = {}

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true
      current = {}
      continue
    }
    if (line === 'END:VEVENT') {
      inEvent = false
      if (current.title && current.start_time && current.end_time) {
        events.push(current as ParsedVEvent)
      }
      continue
    }
    if (!inEvent) continue

    const colonIdx = line.indexOf(':')
    if (colonIdx === -1) continue

    const prop = line.slice(0, colonIdx).split(';')[0].toUpperCase()
    const value = line.slice(colonIdx + 1)

    switch (prop) {
      case 'SUMMARY':
        current.title = unescapeICalText(value)
        break
      case 'DESCRIPTION':
        current.description = unescapeICalText(value)
        break
      case 'LOCATION':
        current.location = unescapeICalText(value)
        break
      case 'DTSTART':
        current.start_time = parseICalDate(value)
        break
      case 'DTEND':
        current.end_time = parseICalDate(value)
        break
    }
  }

  return events
}

function unescapeICalText(text: string): string {
  return text
    .replace(/\\n/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
}

function parseICalDate(value: string): string {
  // Handle formats: 20260301T100000Z, 20260301T100000, 20260301
  const clean = value.replace(/[^0-9TZ]/g, '')

  if (clean.length >= 15) {
    // YYYYMMDDTHHmmss[Z]
    const y = clean.slice(0, 4)
    const m = clean.slice(4, 6)
    const d = clean.slice(6, 8)
    const h = clean.slice(9, 11)
    const mi = clean.slice(11, 13)
    const s = clean.slice(13, 15)
    const z = clean.endsWith('Z') ? 'Z' : ''
    return `${y}-${m}-${d}T${h}:${mi}:${s}${z || '.000Z'}`
  }

  if (clean.length >= 8) {
    // YYYYMMDD (all-day)
    const y = clean.slice(0, 4)
    const m = clean.slice(4, 6)
    const d = clean.slice(6, 8)
    return `${y}-${m}-${d}T00:00:00.000Z`
  }

  return new Date(value).toISOString()
}
