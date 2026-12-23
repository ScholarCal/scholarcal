import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { eventLinkedNotesResponse } from '@/lib/notes/eventNotesRequest'

export const dynamic = 'force-dynamic'

// ORG-009/ORG-010: notes linked to an event that the key's owner can read.
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const auth = await authenticateAgentKey(request, 'agent:read')
  if (!auth.ok) return auth.response
  return eventLinkedNotesResponse(auth.principal.db, auth.principal.userId, (await params).eventId)
}
