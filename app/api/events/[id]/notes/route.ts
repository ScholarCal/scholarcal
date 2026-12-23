import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { eventLinkedNotesResponse } from '@/lib/notes/eventNotesRequest'

export const dynamic = 'force-dynamic'

// ORG-009: "Notes for this event" on the event detail.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return eventLinkedNotesResponse(createAdminClient(), auth.user.id, (await params).id)
}
