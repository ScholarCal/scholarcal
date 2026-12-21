import { NextResponse } from 'next/server'
import { createHash } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

function tokenHash(token: string | null): string | null {
  if (!token || token.length < 32 || token.length > 128) return null
  return createHash('sha256').update(token).digest('hex')
}

function confirmationPage(token: string): Response {
  const action = `/api/campaigns/unsubscribe?token=${encodeURIComponent(token)}`
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe from ScholarCal</title></head><body style="margin:0;background:#eef0f5;color:#182033;font-family:Arial,sans-serif"><main style="max-width:560px;margin:72px auto;padding:32px;background:white;border-top:4px solid #4f8cff"><h1 style="margin-top:0">Unsubscribe from promotional emails?</h1><p>You will stop receiving ScholarCal promotional email. Account, security, and subscription notices may still be sent when needed.</p><form method="post" action="${action}"><button style="border:0;border-radius:6px;background:#245bdb;color:white;padding:13px 20px;font-weight:700;cursor:pointer" type="submit">Unsubscribe</button></form><p style="margin-top:24px"><a href="https://scholarcal.com">Return to ScholarCal</a></p></main></body></html>`
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
    },
  })
}

/** A normal footer click gets a human confirmation without changing state. */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('token')
  if (!tokenHash(token)) return NextResponse.json({ error: 'Invalid unsubscribe link.' }, { status: 400 })
  return confirmationPage(token!)
}

/** RFC 8058 one-click endpoint. It intentionally needs no login or body. */
export async function POST(request: Request) {
  const digest = tokenHash(new URL(request.url).searchParams.get('token'))
  if (!digest) return NextResponse.json({ error: 'Invalid unsubscribe link.' }, { status: 400 })
  const db = createAdminClient() as any
  const { data: recipient, error } = await db.from('campaign_email_recipients')
    .select('id,email_normalized,campaign_key').eq('unsubscribe_token_hash', digest).maybeSingle()
  if (error || !recipient) return NextResponse.json({ error: 'Invalid unsubscribe link.' }, { status: 404 })

  const now = new Date().toISOString()
  const { error: suppressionError } = await db.from('email_suppressions').upsert({
    email_normalized: recipient.email_normalized, reason: 'unsubscribed', source_program: 'user_announcements',
    detail: `campaign:${recipient.campaign_key}`,
  }, { onConflict: 'email_normalized', ignoreDuplicates: true })
  if (suppressionError) return NextResponse.json({ error: 'Could not unsubscribe right now.' }, { status: 503 })
  await db.from('campaign_email_recipients').update({ status: 'unsubscribed', unsubscribed_at: now, updated_at: now }).eq('id', recipient.id)
  return NextResponse.json({ unsubscribed: true })
}
