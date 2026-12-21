import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { parseRule, deriveActionFilter } from '@/lib/rules/parser'

export const dynamic = 'force-dynamic'

// GET — list all enabled rules for the user
export async function GET() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const { data, error } = await supabase
    .from('user_rules')
    .select('id, rule_text, parsed_condition, action_filter, enabled, priority, created_at')
    .eq('user_id', user.id)
    .order('priority', { ascending: false })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ rules: data ?? [] })
}

const createSchema = z.object({
  rule_text: z.string().min(3).max(500),
})

// POST — create a new rule (server parses the natural language)
export async function POST(req: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const condition = parseRule(parsed.data.rule_text)
  const actionFilter = deriveActionFilter(condition)

  const { data, error } = await supabase
    .from('user_rules')
    .insert({
      user_id: user.id,
      rule_text: parsed.data.rule_text,
      parsed_condition: condition,
      action_filter: actionFilter,
    })
    .select()
    .single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ rule: data }, { status: 201 })
}
