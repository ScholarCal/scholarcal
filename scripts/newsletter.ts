import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import dotenv from 'dotenv'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { approvalCode, approve, audience, campaignKey, compose, deliver, digest, firstName, type Issue } from '../lib/campaigns/newsletter/newsletter'
import { resendOnce } from '../lib/campaigns/newsletter/resend'

type Db = SupabaseClient
const ledger = 'campaign_email_recipients'

async function members(db: Db, test?: string) {
  const recipients = new Map<string, { id: string, name: string | null }>()
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw error
    for (const user of data.users) {
      const email = user.email?.trim().toLowerCase()
      if (!email || (test && email !== test)) continue
      recipients.set(email, { id: user.id, name: firstName(user.user_metadata) })
      if (test) return recipients
    }
    if (data.users.length < 200) return recipients
  }
}

async function suppressions(db: Db) {
  const emails = new Set<string>()
  let after = ''
  for (;;) {
    const { data, error } = await db.from('email_suppressions').select('email_normalized')
      .gt('email_normalized', after).order('email_normalized').limit(200)
    if (error) throw error
    if (!data.length) return emails
    for (const row of data) emails.add(after = row.email_normalized)
  }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    issue: { type: 'string' }, approve: { type: 'string' }, 'test-to': { type: 'string' },
  } })
  const mode = positionals[0] ?? 'prepare'
  const test = values['test-to']?.trim().toLowerCase()
  if (!values.issue || positionals.length > 1 || !['prepare', 'send'].includes(mode) ||
    (values['test-to'] !== undefined && !test)) throw Error('Use prepare or send --issue <path> [--test-to <email>]')
  dotenv.config({ path: '.env.local' })
  const issue: Issue = JSON.parse(readFileSync(values.issue, 'utf8'))
  const postal = process.env.NEWSLETTER_POSTAL_ADDRESS?.trim() || ''
  const previewPostal = postal || '[Postal address required before sending]'
  const preview = compose(issue, previewPostal)
  const hash = digest(preview)
  const key = process.env.RESEND_API_KEY
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } })
  const recipients = await members(db, test)
  const { emails, relay } = audience(test ? [test] : [...recipients.keys()], await suppressions(db))
  console.log(`${emails.length} recipients, ${relay} Apple relay skipped. Content SHA-256 ${hash}`)
  if (test && emails.length !== 1) throw Error('Ineligible test address')
  if (mode === 'prepare') {
    const named = emails.filter(email => recipients.get(email)?.name).length
    console.log(`${named} with a first name, ${emails.length - named} fallback`)
    const sample = compose(issue, previewPostal, 'PREVIEW', 'Alex')
    const fallback = compose(issue, previewPostal, 'PREVIEW', null)
    console.log('Approval code', approvalCode(issue.id, preview, emails, test))
    const dir = mkdtempSync(join(tmpdir(), 'scholarcal-newsletter-'))
    const csv = emails.map(s => '"' + s.replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"')
    for (const [name, body] of Object.entries({
      'preview.html': sample.html, 'preview.txt': sample.text,
      'fallback.html': fallback.html, 'fallback.txt': fallback.text,
      'recipients.csv': ['email', ...csv, ''].join('\n'),
    })) writeFileSync(join(dir, name), body, { mode: 0o600 })
    console.log('Private preview directory', dir)
    return
  }

  approve(issue.id, preview, postal, emails, test, values.approve)
  if (!key) throw Error('Missing RESEND_API_KEY')
  const campaign = campaignKey(issue.id, hash, Boolean(test))
  for (const email of emails) {
    const recipient = recipients.get(email)
    const attempt = randomUUID()
    const status = await deliver(issue, postal, {
      async claim(tokenHash) {
        const { error } = await db.from(ledger).insert({
          campaign_key: campaign, user_id: test ? null : recipient?.id, email_normalized: email,
          unsubscribe_token_hash: tokenHash, status: 'sending', send_attempt_id: attempt,
          send_started_at: new Date().toISOString(),
        })
        if (error?.code === '23505') return false
        if (error) throw error
        return true
      },
      async suppressed() {
        const { data, error } = await db.from('email_suppressions').select('email_normalized')
          .eq('email_normalized', email).maybeSingle()
        if (error) throw error
        return Boolean(data)
      },
      send: message => resendOnce(key, campaign, email, message),
      async finish(status, id) {
        const now = new Date().toISOString()
        const { error } = await db.from(ledger).update({
          status, provider_message_id: id, sent_at: id ? now : null, updated_at: now,
        }).eq('send_attempt_id', attempt).eq('status', 'sending')
        if (error) throw error
      },
    }, recipient?.name ?? null)
    console.log(attempt, status)
    if (status === 'failed' || status === 'uncertain') throw Error('Stopped for manual delivery review')
    if (status === 'sent') await pause(1000)
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
