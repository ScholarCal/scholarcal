import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { getUserProductTier, getUserTier, insertAudit } from '@/lib/automations/api'
import { validateStepsForTier } from '@/lib/automations/policy'
import type { AutomationStep } from '@/lib/automations/schema'

export const dynamic = 'force-dynamic'

const MAX_SCHEDULE_HORIZON_MS = 365 * 24 * 60 * 60 * 1000

const scheduleMessageSchema = z.object({
  to: z.array(z.string().email()).min(1).max(10),
  subject: z.string().min(1).max(255),
  body: z.string().min(1).max(20_000),
  send_at: z.string().datetime(),
  provider: z.enum(['google', 'microsoft']).default('google'),
  cc: z.array(z.string().email()).max(10).optional().default([]),
  bcc: z.array(z.string().email()).max(10).optional().default([]),
})

/**
 * Schedule a one-shot email draft for the owner's Send approval.
 *
 * The automation holds the draft when the scheduled sweep passes send_at.
 * The owner reviews the held email in ScholarCal before delivery.
 */
export async function POST(request: Request) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:write')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:write required' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = scheduleMessageSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const now = Date.now()
  const sendAt = new Date(parsed.data.send_at)
  if (sendAt.getTime() <= now) {
    return NextResponse.json({ error: 'send_at must be in the future' }, { status: 400 })
  }
  if (sendAt.getTime() > now + MAX_SCHEDULE_HORIZON_MS) {
    return NextResponse.json({ error: 'send_at must be within one year' }, { status: 400 })
  }

  const productTier = await getUserProductTier(supabase, auth.userId)
  const tier = await getUserTier(supabase, auth.userId)

  // Same plan gate as interactive email sending: free plans cannot send.
  if (productTier === 'free') {
    return NextResponse.json({
      error: 'Email sending is available on paid plans. Upgrade to continue.',
      code: 'UPGRADE_REQUIRED_EMAIL_SEND',
    }, { status: 403 })
  }

  const steps: AutomationStep[] = [{
    contract: 'email.send',
    risk: 'HIGH',
    // The scheduled step can hold the draft without workflow confirmation.
    confirm: false,
    depends_on: [],
    preconditions: ['mail.provider_connected', 'mail.recipient_valid'],
    postconditions: ['mail.held'],
    write_set: ['held_agent_emails'],
    ttl_seconds: 3600,
    payload: {
      provider: parsed.data.provider,
      to: parsed.data.to,
      cc: parsed.data.cc,
      bcc: parsed.data.bcc,
      subject: parsed.data.subject,
      body: parsed.data.body,
    },
  }]

  const policy = validateStepsForTier(steps, tier, productTier)
  if (!policy.valid) {
    return NextResponse.json({
      error: 'This plan cannot schedule email sends',
      details: policy.errors,
    }, { status: 403 })
  }

  const { data: automation, error } = await supabase
    .from('automations')
    .insert({
      user_id: auth.userId,
      name: `Scheduled email: ${parsed.data.subject.slice(0, 60)}`,
      description: `One-shot email to ${parsed.data.to.join(', ')} scheduled via public API`,
      source: 'manual',
      trigger_type: 'schedule',
      trigger_config: {
        run_at: sendAt.toISOString(),
        preapproved_at: new Date(now).toISOString(),
        preapproved_via: 'public_api',
      },
      workflow_spec: { steps },
      risk_summary: { step_count: steps.length, highest_risk: 'HIGH' },
      validation_errors: [],
      state: 'active',
    } as never)
    .select('id, state, trigger_config')
    .single()

  if (error || !automation) {
    return NextResponse.json({ error: error?.message ?? 'Failed to schedule message' }, { status: 500 })
  }

  await insertAudit(supabase, auth.userId, 'automation', (automation as { id: string }).id, 'SCHEDULED_MESSAGE_CREATED', {
    source: 'api/public/v1/messages/schedule POST',
    send_at: sendAt.toISOString(),
    recipient_count: parsed.data.to.length,
    provider: parsed.data.provider,
  })

  return NextResponse.json({
    scheduled_message: {
      automation_id: (automation as { id: string }).id,
      send_at: sendAt.toISOString(),
      to: parsed.data.to,
      subject: parsed.data.subject,
      provider: parsed.data.provider,
      state: 'scheduled',
    },
  }, { status: 201 })
}

/** Cancel a scheduled message before it fires: DELETE ?id=<automation_id>. */
export async function DELETE(request: Request) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:write')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:write required' }, { status: 403 })
  }

  const id = new URL(request.url).searchParams.get('id')?.trim()
  if (!id || !z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Missing or invalid id query param' }, { status: 400 })
  }

  const { data: automation, error } = await supabase
    .from('automations')
    .select('id, state, trigger_type, trigger_config')
    .eq('id', id)
    .eq('user_id', auth.userId)
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const record = automation as { id: string; state: string; trigger_type: string; trigger_config: { run_at?: string } | null } | null
  if (!record || record.trigger_type !== 'schedule' || !record.trigger_config?.run_at) {
    return NextResponse.json({ error: 'Scheduled message not found' }, { status: 404 })
  }
  if (record.state !== 'active') {
    return NextResponse.json({
      error: record.state === 'completed'
        ? 'This message already fired and cannot be cancelled'
        : 'This message is not active',
    }, { status: 409 })
  }

  const { error: cancelError } = await supabase
    .from('automations')
    .update({ state: 'canceled' } as never)
    .eq('id', id)
    .eq('user_id', auth.userId)
    .eq('state', 'active')

  if (cancelError) return NextResponse.json({ error: cancelError.message }, { status: 500 })

  await insertAudit(supabase, auth.userId, 'automation', id, 'SCHEDULED_MESSAGE_CANCELED', {
    source: 'api/public/v1/messages/schedule DELETE',
  })

  return NextResponse.json({ success: true, automation_id: id, state: 'canceled' })
}
