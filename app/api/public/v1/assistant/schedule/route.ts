import { enabled } from '@/lib/mcpOAuth/config'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { POST as schedule } from '@/app/api/assistant/schedule/route'
import { toPublicQuotaResponse } from '@/lib/billing/publicQuota'

export const dynamic = 'force-dynamic'

const requestSchema = z.object({
  message: z.string().trim().min(1).max(8_000),
  idempotency_key: z.string().uuid(),
})

/** Stable API-key adapter over the canonical assistant scheduling boundary. */
export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const authorization = request.headers.get('authorization')
  if (!authorization || (!authorization.startsWith('Bearer sc-') && !(enabled() && authorization.startsWith('Bearer sc_at_')))) {
    return NextResponse.json({ error: 'A ScholarCal API key is required' }, { status: 401 })
  }

  const response = await schedule(new Request(authorization.startsWith('Bearer sc_at_') ? request.url : new URL('/api/assistant/schedule', request.url), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorization,
    },
    body: JSON.stringify({
      message: parsed.data.message,
      command_id: parsed.data.idempotency_key,
      history: [],
    }),
  }))
  // PRC-007: agents get 402 QUOTA_EXCEEDED / 403 UPGRADE_REQUIRED, not the
  // app's 429 USAGE_LIMIT_REACHED.
  return toPublicQuotaResponse(response, new URL(request.url).origin)
}

