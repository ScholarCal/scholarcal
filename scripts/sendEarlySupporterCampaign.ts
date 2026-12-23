/**
 * Validates or sends the fixed early-supporter audience. Dry-run is the default;
 * live delivery requires --send. A recipient is claimed in the database before
 * one Gmail API attempt, and ambiguous failures are never retried automatically.
 */
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import dotenv from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import { EarlySupporterEmailComposer } from '../lib/campaigns/EarlySupporterEmailComposer'
import { ensureFreshToken, getGoogleConnection, sendGmailOnce } from '../lib/integrations/google'
import { GOOGLE_MAIL_SCOPE } from '../lib/integrations/scopeCheck'

const CAMPAIGN = 'early_supporter_2026'
const SENDER = 'hello@scholarcal.com'

function argumentsFrom(argv: string[]) {
  const values: Record<string, string | boolean> = {}
  for (let index = 0; index < argv.length; index += 1) {
    const current = argv[index]
    if (!current.startsWith('--')) continue
    const key = current.slice(2)
    if (key === 'send') values.send = true
    else values[key] = argv[++index] ?? ''
  }
  return values
}

function csvRows(source: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []; let value = ''; let quoted = false
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (character === '"' && quoted && source[index + 1] === '"') { value += '"'; index++; continue }
    if (character === '"') { quoted = !quoted; continue }
    if (character === ',' && !quoted) { row.push(value); value = ''; continue }
    if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && source[index + 1] === '\n') index++
      row.push(value); if (row.some(Boolean)) rows.push(row)
      row = []; value = ''; continue
    }
    value += character
  }
  if (value || row.length) { row.push(value); rows.push(row) }
  return rows
}

function readAudience(path: string) {
  const [headers, ...rows] = csvRows(fs.readFileSync(path, 'utf8'))
  const index = Object.fromEntries(headers.map((header, position) => [header, position]))
  for (const required of ['name', 'email', 'accept_offer_url', 'unsubscribe_url', 'offer_expiry_date']) {
    if (index[required] === undefined) throw new Error(`Audience CSV is missing ${required}`)
  }
  return rows.map((row) => ({
    name: row[index.name] ?? '', email: (row[index.email] ?? '').trim().toLowerCase(),
    acceptOfferUrl: row[index.accept_offer_url] ?? '', unsubscribeUrl: row[index.unsubscribe_url] ?? '',
    offerExpiryDate: row[index.offer_expiry_date] ?? '',
  }))
}

async function senderUser(db: ReturnType<typeof createClient>) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw error
    const sender = data.users.find((user) => user.email?.toLowerCase() === SENDER)
    if (sender) return sender
    if (data.users.length < 200) throw new Error(`${SENDER} is not a ScholarCal account`)
  }
}

async function main() {
  const args = argumentsFrom(process.argv.slice(2))
  const audiencePath = String(args.csv ?? '')
  if (!audiencePath) throw new Error('Provide --csv /absolute/path/to/early-supporters.csv')
  dotenv.config({ path: String(args.env ?? '.env.local') })
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Supabase service credentials are required')
  const db = createClient(url, key, { auth: { persistSession: false } }) as any
  const audience = readAudience(audiencePath)
  const limit = args.limit ? Number(args.limit) : audience.length
  const composer = new EarlySupporterEmailComposer(
    fs.readFileSync('docs/campaigns/early-supporter/email.template.html', 'utf8'),
    fs.readFileSync('docs/campaigns/early-supporter/email.txt', 'utf8'),
  )
  const messages = audience.slice(0, limit).map((recipient) => ({ recipient, message: composer.compose(recipient) }))
  if (!args.send) {
    console.log(`Validated ${messages.length} personalized messages. No email sent; pass --send for live delivery.`)
    return
  }

  const sender = await senderUser(db)
  const { data: integration, error: integrationError } = await db.from('calendar_integrations')
    .select('scopes,status').eq('user_id', sender.id).eq('provider', 'google')
    .in('status', ['active', 'expired']).maybeSingle()
  if (integrationError || !integration?.scopes?.includes(GOOGLE_MAIL_SCOPE)) {
    throw new Error(`${SENDER} does not have a refreshable Gmail send authorization`)
  }
  const connection = await getGoogleConnection(db, sender.id)
  if (!connection) throw new Error(`No Google connection for ${SENDER}`)
  const fresh = await ensureFreshToken(db, connection)

  let sent = 0; let skipped = 0; let uncertain = 0
  for (const { recipient, message } of messages) {
    const { data: ledger, error: ledgerError } = await db.from('campaign_email_recipients')
      .select('id,status,offer_id').eq('campaign_key', CAMPAIGN).eq('email_normalized', recipient.email).maybeSingle()
    if (ledgerError || !ledger) throw new Error(`No campaign ledger row for ${recipient.email}`)
    if (ledger.status !== 'prepared') { skipped++; continue }
    const { data: suppression, error: suppressionError } = await db.from('email_suppressions')
      .select('email_normalized').eq('email_normalized', recipient.email).maybeSingle()
    if (suppressionError) throw suppressionError
    if (suppression) {
      await db.from('campaign_email_recipients').update({ status: 'skipped', error: 'globally suppressed' }).eq('id', ledger.id).eq('status', 'prepared')
      skipped++; continue
    }

    const attemptId = randomUUID(); const startedAt = new Date().toISOString()
    const { data: claimed } = await db.from('campaign_email_recipients').update({
      status: 'sending', send_attempt_id: attemptId, send_started_at: startedAt, error: null,
    }).eq('id', ledger.id).eq('status', 'prepared').select('id').maybeSingle()
    if (!claimed) { skipped++; continue }
    try {
      const result = await sendGmailOnce(fresh, message)
      const completedAt = new Date().toISOString()
      await db.from('campaign_email_recipients').update({
        status: 'sent', provider_message_id: result.messageId, sent_at: completedAt, updated_at: completedAt,
      }).eq('id', ledger.id).eq('send_attempt_id', attemptId)
      await db.from('campaign_offers').update({ sent_at: completedAt, updated_at: completedAt }).eq('id', ledger.offer_id)
      sent++
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error)
      const definitive = /^GOOGLE_MAIL_(?:ERROR:4\d\d|SCOPE_MISSING)/.test(messageText)
      await db.from('campaign_email_recipients').update({
        status: definitive ? 'failed' : 'uncertain', error: messageText.slice(0, 1000), updated_at: new Date().toISOString(),
      }).eq('id', ledger.id).eq('send_attempt_id', attemptId)
      if (!definitive) uncertain++
      console.error(`Delivery ${definitive ? 'failed' : 'is uncertain'} for ${recipient.email}: ${messageText}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000))
  }
  console.log(`Campaign complete: ${sent} sent, ${skipped} skipped, ${uncertain} uncertain.`)
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 })
