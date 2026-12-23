import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { listMemberOrganizations } from '@/lib/notes/orgTags'

export const dynamic = 'force-dynamic'

// ORG-007/ORG-008: organizations the signed-in user can tag notes and
// meetings with and filter by (accepted memberships only).
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 })
  try {
    return NextResponse.json({ success: true, organizations: await listMemberOrganizations(auth.supabase as any, auth.user.id) })
  } catch {
    return NextResponse.json({ error: 'Could not load organizations', code: 'ORG_TAG_STORAGE_FAILED' }, { status: 500 })
  }
}
