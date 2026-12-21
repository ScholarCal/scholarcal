import { NextRequest, NextResponse } from 'next/server'
import { getEventById, updateEvent, deleteEvent } from '@/lib/db'
import { createClient } from '@/lib/supabase/server'
import { parseSeriesOccurrenceId, storedEventId } from '@/lib/calendar/seriesOccurrenceId'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Returns the caller, whose id every query below is scoped to.
 *
 * The user used to be fetched and then dropped on the floor, while the helpers
 * ran on a service-role client keyed only by event id — so authentication
 * happened but authorization did not. See the note in src/lib/db.ts.
 */
async function requireUser() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) throw new Error('Unauthorized')
  return user
}

function errorResponse(error: unknown, message: string) {
  if (error instanceof Error && error.message === 'Unauthorized') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return NextResponse.json({ error: message }, { status: 500 })
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser()
    const id = storedEventId((await params).id)
    const event = await getEventById(id, user.id)
    // Also the answer when the event belongs to somebody else — a 403 would
    // confirm the id exists.
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }
    return NextResponse.json(event)
  } catch (error) {
    console.error('Error fetching event:', error)
    return errorResponse(error, 'Failed to fetch event')
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser()
    const requestedId = (await params).id
    const id = storedEventId(requestedId)
    const updates = await request.json().catch(() => null)
    if (!updates || typeof updates !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }
    // An edit made on a later year of a series with no end must not restart
    // the series in that year: this route keeps the stored dates.
    if (parseSeriesOccurrenceId(requestedId)) {
      delete (updates as Record<string, unknown>).start_time
      delete (updates as Record<string, unknown>).end_time
    }

    const updated = await updateEvent(id, updates as Record<string, unknown>, user.id)
    if (!updated) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }
    return NextResponse.json(updated)
  } catch (error) {
    console.error('Error updating event:', error)
    return errorResponse(error, 'Failed to update event')
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser()
    const id = storedEventId((await params).id)
    const deleted = await deleteEvent(id, user.id)
    if (!deleted) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }
    return new NextResponse(null, { status: 204 })
  } catch (error) {
    console.error('Error deleting event:', error)
    return errorResponse(error, 'Failed to delete event')
  }
}
