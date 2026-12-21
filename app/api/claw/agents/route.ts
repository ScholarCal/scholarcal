import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import { getClawServiceDb } from '@/lib/claw/serverDb'
import { generateClawKeypair } from '@/lib/claw/keys'
import { issueAit, mintDid } from '@/lib/claw/ait'

export const dynamic = 'force-dynamic'

const registerSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9._-]+$/, 'alphanumeric plus . _ - only'),
    framework: z.string().min(1).max(32).default('scholarcal'),
    /** BYO agent (OpenClaw etc.): base64url 32-byte Ed25519 public key. */
    public_key: z.string().optional(),
    /** Platform agent: ScholarCal generates and custodies the keypair. */
    provision: z.boolean().optional().default(false),
  })
  .refine((value) => Boolean(value.public_key) !== value.provision, {
    message: 'Provide either public_key (external agent) or provision: true (platform agent)',
  })

/** List the caller's agent identities. */
export async function GET() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const { data, error } = await (supabase as any)
    .from('claw_agent_identities')
    .select('id, did, owner_did, name, framework, public_key, kind, status, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ identities: data ?? [] })
}

/**
 * Register an agent identity and issue its first AIT.
 * External agents bring their own public key (the private key never leaves
 * their machine); platform agents get a ScholarCal-custodied keypair.
 */
export async function POST(request: Request) {
  let config
  try {
    config = getRegistryConfig()
  } catch {
    return NextResponse.json({ error: 'Registry not configured' }, { status: 503 })
  }

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = registerSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const provision = parsed.data.provision
  const keypair = provision ? generateClawKeypair() : null
  const publicKey = provision ? keypair!.publicKey : parsed.data.public_key!

  if (Buffer.from(publicKey, 'base64url').length !== 32) {
    return NextResponse.json({ error: 'public_key must be a base64url 32-byte Ed25519 key' }, { status: 400 })
  }

  // One owner DID per user, reused across their agents.
  const { data: existing } = await (supabase as any)
    .from('claw_agent_identities')
    .select('owner_did')
    .eq('user_id', user.id)
    .limit(1)
  const ownerDid = existing?.[0]?.owner_did ?? mintDid(config.host)
  const agentDid = mintDid(config.host)

  const { data: identity, error: insertError } = await (supabase as any)
    .from('claw_agent_identities')
    .insert({
      user_id: user.id,
      did: agentDid,
      owner_did: ownerDid,
      name: parsed.data.name,
      framework: parsed.data.framework,
      public_key: publicKey,
      kind: provision ? 'platform' : 'external',
    })
    .select('id, did, owner_did, name, framework, public_key, kind, status, created_at')
    .single()

  if (insertError || !identity) {
    return NextResponse.json({ error: insertError?.message ?? 'Failed to register agent' }, { status: 500 })
  }

  if (provision && keypair) {
    const serviceDb = getClawServiceDb()
    const { error: secretError } = await (serviceDb as any)
      .from('claw_agent_secrets')
      .insert({ identity_id: identity.id, private_key: keypair.privateKey })
    if (secretError) {
      return NextResponse.json({ error: 'Failed to store platform agent key' }, { status: 500 })
    }
  }

  const ait = await issueAit({
    registryJwk: config.jwk,
    kid: config.kid,
    issuer: config.issuer,
    agentDid,
    ownerDid,
    name: parsed.data.name,
    framework: parsed.data.framework,
    agentPublicKey: publicKey,
  })

  await (supabase as any)
    .from('claw_agent_identities')
    .update({ current_jti: JSON.parse(Buffer.from(ait.split('.')[1], 'base64url').toString()).jti })
    .eq('id', identity.id)
    .eq('user_id', user.id)

  return NextResponse.json({ identity, ait }, { status: 201 })
}
