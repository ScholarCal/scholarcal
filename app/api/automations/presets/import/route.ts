import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createAutomationSchema, type CreateAutomationInput } from '@/lib/automations/schema'
import { getUserTier, insertAudit, requireUser } from '@/lib/automations/api'
import { requiredConfirmation, validateStepsForTier } from '@/lib/automations/policy'
import { DEFAULT_PRESET_ORDER, PRESET_DEFINITIONS, type PresetKey } from '@/lib/automations/presets'

export const dynamic = 'force-dynamic'

const importSchema = z.object({
  presets: z.array(z.enum([
    'daily_inbox_cleanup',
    'reply_drafting_queue_no_auto_send',
    'action_required_to_tasks_and_tentative_blocks',
  ])).optional(),
  activate: z.boolean().optional().default(false),
  overwrite: z.boolean().optional().default(false),
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const { user, response } = await requireUser(supabase)
  if (!user) return response!

  let body: unknown = {}
  try {
    body = await request.json()
  } catch {
    // optional body
  }

  const parsed = importSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const requested = parsed.data.presets ?? DEFAULT_PRESET_ORDER
  const tier = await getUserTier(supabase, user.id)

  const results: Array<Record<string, unknown>> = []

  for (const key of requested) {
    const preset = PRESET_DEFINITIONS[key as PresetKey]
    if (!preset) continue

    const validPreset = createAutomationSchema.parse(preset) as CreateAutomationInput
    const normalizedSteps = validPreset.workflow_spec.steps.map((s) => ({
      ...s,
      confirm: s.confirm ?? requiredConfirmation(s.risk),
    }))

    const policy = validateStepsForTier(normalizedSteps, tier)

    if (!policy.valid) {
      results.push({ preset: key, status: 'skipped_policy', errors: policy.errors })
      continue
    }

    const targetState = parsed.data.activate ? 'active' : 'validated'

    const { data: existing } = await supabase
      .from('automations')
      .select('id, state')
      .eq('user_id', user.id)
      .eq('name', validPreset.name)
      .maybeSingle()

    if (existing && !parsed.data.overwrite) {
      results.push({ preset: key, status: 'exists', automation_id: existing.id, state: existing.state })
      continue
    }

    if (existing && parsed.data.overwrite) {
      const { data: updated, error: updateError } = await supabase
        .from('automations')
        .update({
          description: validPreset.description ?? null,
          source: validPreset.source,
          trigger_type: validPreset.trigger_type,
          trigger_config: validPreset.trigger_config,
          workflow_spec: { steps: normalizedSteps },
          risk_summary: {
            step_count: normalizedSteps.length,
          },
          validation_errors: [],
          state: targetState,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
        .eq('user_id', user.id)
        .select('id, state')
        .single()

      if (updateError || !updated) {
        results.push({ preset: key, status: 'error', error: updateError?.message ?? 'Update failed' })
        continue
      }

      await insertAudit(supabase, user.id, 'automation', updated.id, 'AUTOMATION_PRESET_IMPORTED', {
        source: 'api/automations/presets/import POST',
        preset: key,
        overwrite: true,
        state: updated.state,
      })

      results.push({ preset: key, status: 'updated', automation_id: updated.id, state: updated.state })
      continue
    }

    const { data: created, error: createError } = await supabase
      .from('automations')
      .insert({
        user_id: user.id,
        name: validPreset.name,
        description: validPreset.description ?? null,
        source: validPreset.source,
        trigger_type: validPreset.trigger_type,
        trigger_config: validPreset.trigger_config,
        workflow_spec: { steps: normalizedSteps },
        risk_summary: {
          step_count: normalizedSteps.length,
        },
        validation_errors: [],
        state: targetState,
      })
      .select('id, state')
      .single()

    if (createError || !created) {
      results.push({ preset: key, status: 'error', error: createError?.message ?? 'Create failed' })
      continue
    }

    await insertAudit(supabase, user.id, 'automation', created.id, 'AUTOMATION_PRESET_IMPORTED', {
      source: 'api/automations/presets/import POST',
      preset: key,
      overwrite: false,
      state: created.state,
    })

    results.push({ preset: key, status: 'created', automation_id: created.id, state: created.state })
  }

  return NextResponse.json({
    success: true,
    imported: results,
    tier,
  })
}
