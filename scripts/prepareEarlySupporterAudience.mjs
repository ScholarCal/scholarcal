/**
 * Creates the fixed early-supporter audience and writes the only copy of raw
 * offer/unsubscribe links to a caller-specified local CSV. It never sends mail.
 *
 * Usage:
 *   node scripts/prepareEarlySupporterAudience.mjs --expires 2026-10-20T03:59:59Z --out /private/tmp/early-supporters.csv
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import dotenv from 'dotenv'
import { createClient } from '@supabase/supabase-js'

const args = {}
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index]
  const value = process.argv[index + 1]
  if (key?.startsWith('--') && value) args[key.slice(2)] = value
}
const expiresAt = new Date(args.expires || '')
const output = args.out
if (!output || !Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()) throw new Error('Provide --expires at one calendar month after the send date, 11:59 PM Eastern, plus --out local CSV path.')

dotenv.config({ path: '.env.local' })
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const campaign = 'early_supporter_2026'
const excluded = new Set([
  'app-review@scholarcal.com', 'chimera_idor_a@mailinator.com', 'chimera_idor_b@mailinator.com',
  'chimera_idor_a2@mailinator.com', 'testuserscholarcal@gmail.com',
  'hello@scholarcal.com',
  ...(process.env.CAMPAIGN_EXCLUDE_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
])
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex')
const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`

const users = []
for (let page = 1; ; page++) {
  const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
  if (error) throw error
  users.push(...data.users)
  if (data.users.length < 200) break
}

const { data: subscriptions, error: subscriptionsError } = await db.from('billing_provider_subscriptions')
  .select('user_id,status,environment')
if (subscriptionsError) throw subscriptionsError
const subscribedUsers = new Set((subscriptions || [])
  .filter((row) => ['active', 'trialing', 'past_due', 'grace_period'].includes(row.status)
    && (!row.environment || row.environment === 'production'))
  .map((row) => row.user_id))
const expiryLabel = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
}).format(expiresAt)

const rows = []
for (const user of users) {
  const email = String(user.email || '').trim().toLowerCase()
  if (!email || excluded.has(email) || email.endsWith('@example.com') || subscribedUsers.has(user.id)) continue
  const offerToken = crypto.randomBytes(32).toString('base64url')
  const unsubscribeToken = crypto.randomBytes(32).toString('base64url')
  const { data: offer, error: offerError } = await db.from('campaign_offers').upsert({
    campaign_key: campaign, user_id: user.id, token_hash: hash(offerToken), plan_key: 'pro_monthly', expires_at: expiresAt.toISOString(),
  }, { onConflict: 'campaign_key,user_id', ignoreDuplicates: true }).select('id').maybeSingle()
  if (offerError || !offer) throw new Error(`Could not create a new offer for ${email}; do not rerun against an existing audience.`)
  const name = [user.user_metadata?.full_name, user.user_metadata?.name]
    .find((value) => typeof value === 'string' && value.trim())?.trim() || ''
  if (!name) throw new Error(`Recipient name must be resolved before generating an offer for ${email}`)
  const { error: recipientError } = await db.from('campaign_email_recipients').insert({ campaign_key: campaign, user_id: user.id, email_normalized: email, recipient_name: name || null, offer_id: offer.id, unsubscribe_token_hash: hash(unsubscribeToken) })
  if (recipientError) throw recipientError
  rows.push([name, email, `https://scholarcal.com/offer/early-supporter?token=${offerToken}`, `https://scholarcal.com/api/campaigns/unsubscribe?token=${unsubscribeToken}`, expiryLabel])
}
fs.writeFileSync(output, ['name,email,accept_offer_url,unsubscribe_url,offer_expiry_date', ...rows.map((row) => row.map(quote).join(','))].join('\n') + '\n', { mode: 0o600 })
console.log(`Prepared ${rows.length} recipients. Local link CSV: ${output}`)
