import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { draftAutomationFromPrompt } from '@/lib/automations/nlp'
import { getUserProductTier, getUserTier, insertAudit, requireUser } from '@/lib/automations/api'
import { validateStepsForTier } from '@/lib/automations/policy'
import { canUseGmailInbox, INBOX_CONTRACTS, inboxBetaResponseBody } from '@/lib/integrations/inboxAccess'

const schema = z.object({
  prompt: z.string().min(5),
  create: z.boolean().optional().default(false),
  inbox_provider: z.enum(['google', 'microsoft']).optional(),
  cleanup_mode: z.enum(['safe', 'deep']).optional(),
})

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const productTier = await getUserProductTier(supabase, user.id)
  let draft = draftAutomationFromPrompt(parsed.data.prompt, {
    inboxProvider: parsed.data.inbox_provider,
    cleanupMode: parsed.data.cleanup_mode,
    productTier,
  })
  // Inbox cleanup/reads are limited to the inbox beta allowlist (SEC-009).
  // Send/draft automations stay available to everyone.
  if (draft.steps.some((step) => INBOX_CONTRACTS.has(step.contract)) && !canUseGmailInbox(user)) {
    return NextResponse.json(inboxBetaResponseBody(), { status: 403 })
  }
  const tier = await getUserTier(supabase, user.id)
  let policy = validateStepsForTier(draft.steps, tier, productTier)

  const needsInboxProvider = draft.missing.includes('inbox_provider')
  let activeInboxProviders: Array<'google' | 'microsoft'> = []

  if (needsInboxProvider) {
    const { data: integrations } = await supabase
      .from('calendar_integrations')
      .select('provider, status')
      .eq('user_id', user.id)
      .in('provider', ['google', 'microsoft'])
      .eq('status', 'active')

    activeInboxProviders = Array.from(new Set(
      (integrations ?? [])
        .map((row) => row.provider)
        .filter((provider): provider is 'google' | 'microsoft' => provider === 'google' || provider === 'microsoft'),
    ))

    if (activeInboxProviders.length === 1) {
      draft = draftAutomationFromPrompt(parsed.data.prompt, {
        inboxProvider: activeInboxProviders[0],
        cleanupMode: parsed.data.cleanup_mode,
        productTier,
      })
      policy = validateStepsForTier(draft.steps, tier, productTier)
    }
  }

  const upgrade = (() => {
    const upgradeCode = draft.missing.find((item) => item.startsWith('upgrade_required:'))
    if (!upgradeCode) return null
    if (upgradeCode.endsWith('gmail_send')) {
      return {
        code: 'UPGRADE_REQUIRED_GMAIL_SEND',
        message: 'Email sending is available on paid plans. Upgrade to continue.',
      }
    }
    if (upgradeCode.endsWith('gmail_clean_destructive')) {
      return {
        code: 'UPGRADE_REQUIRED_DESTRUCTIVE_CLEAN',
        message: 'Destructive inbox cleaning is available on paid plans. Upgrade to continue.',
      }
    }
    return {
      code: 'UPGRADE_REQUIRED',
      message: 'This automation requires a higher plan.',
    }
  })()

  const clarification = (() => {
    const stillNeedsInboxProvider = draft.missing.includes('inbox_provider')
    if (!stillNeedsInboxProvider) return null

    if (activeInboxProviders.length === 0) {
      return {
        code: 'CONNECT_INBOX_PROVIDER',
        question: 'No inbox is connected yet. Connect Gmail or Outlook first.',
        options: [],
      }
    }

    return {
      code: 'SELECT_INBOX_PROVIDER',
      question: 'Which inbox should I use?',
      options: activeInboxProviders.map((provider) => ({
        value: provider,
        label: provider === 'google' ? 'Gmail (Google)' : 'Outlook (Microsoft)',
      })),
    }
  })()

  if (!parsed.data.create) {
    return NextResponse.json({
      status: 'draft',
      draft,
      policy,
      creatable: policy.valid && draft.missing.length === 0,
      requires_clarification: clarification !== null,
      clarification,
      upgrade,
    })
  }

  if (!policy.valid || draft.missing.length > 0 || clarification) {
    return NextResponse.json({
      status: 'needs_input',
      error: 'Draft has unresolved policy violations or missing fields',
      draft,
      policy,
      missing: draft.missing,
      creatable: false,
      requires_clarification: clarification !== null,
      clarification,
      upgrade,
    })
  }

  const { data, error } = await supabase
    .from('automations')
    .insert({
      user_id: user.id,
      name: draft.name,
      description: `NLP-generated from: ${parsed.data.prompt}`,
      source: 'nlp',
      trigger_type: 'manual',
      trigger_config: {},
      workflow_spec: { steps: draft.steps },
      risk_summary: { step_count: draft.steps.length },
      validation_errors: [],
      state: 'validated',
    })
    .select('*')
    .single()

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Failed to create automation' }, { status: 500 })
  }

  await insertAudit(supabase, user.id, 'automation', data.id, 'AUTOMATION_CREATED_FROM_NLP', {
    source: 'api/automations/nlp POST',
    prompt: parsed.data.prompt,
  })

  return NextResponse.json({ automation: data, draft, policy }, { status: 201 })
}
