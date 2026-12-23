import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'

const hosts = new Set(['scholarcal.com', 'discord.gg', 'testflight.apple.com', 'apps.apple.com', 'chromewebstore.google.com'])
const copy = z.string().trim().min(1)
const link = z.object({
  label: copy,
  url: copy.refine(value => {
    if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value) || !URL.canParse(value)) return false
    const url = new URL(value)
    return hosts.has(url.hostname) && !url.username && !url.password && !url.port
  }, 'Invalid newsletter link').transform(value => new URL(value).href),
}).strict()
const issueSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{3,60}$/),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  subject: copy.regex(/^[^\r\n]+$/),
  preheader: copy,
  headline: copy.regex(/^[^\r\n]+$/),
  intro: copy,
  sections: z.array(z.object({ title: copy, body: copy, link: link.optional() }).strict()).min(1).max(8),
  cta: link.optional(),
  signoff: copy.optional(),
}).strict()
export type Issue = z.infer<typeof issueSchema>
type Link = z.infer<typeof link>
const textLink = ({ label, url }: Link) => label + ' — ' + url
const htmlLink = ({ label, url }: Link) =>
  `<a style="color:#1957c5;font-weight:bold" href="${escapeHtml(url)}">${escapeHtml(label)} →</a>`

const site = 'https://scholarcal.com'
const replyTo = 'hello@scholarcal.com'
const senderAddress = z.string().email().regex(/@(?:send\.)?scholarcal\.com$/i)

function newsletterFrom() {
  const from = process.env.NEWSLETTER_FROM ?? 'ScholarCal <hello@send.scholarcal.com>'
  const mailbox = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .’'&-]* <([^<>\s]+)>$/u.exec(from)
  if (!mailbox || !senderAddress.safeParse(mailbox[1]).success) {
    throw Error('Set NEWSLETTER_FROM to Name <address> at scholarcal.com or send.scholarcal.com')
  }
  return from
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]!)

function htmlParagraphs(value: string, openingTag = '<p>') {
  return escapeHtml(value).replace(/\r\n?/g, '\n')
    .split(/\n(?:[ \t]*\n)+/)
    .map(paragraph => openingTag + paragraph.replace(/\n/g, '<br>') + '</p>')
    .join('\n')
}

// Owner-excluded personal Gmail addresses, stored as SHA-256 of the normalized address so they stay out of the public repo.
export const EXCLUDED_GMAIL_SHA256: ReadonlySet<string> = new Set([
  '29bcdd8184ba6474c61876540f2ec5651c403d24dd0383cc3a7ece792e54ae0e',
  'e96881e4739b5058aa1a06a2ae3acaf9abe15e9d3c24b8683810f1831604c02b',
])
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

export function audience(input: string[], suppressed: Set<string>, excludedHashes: ReadonlySet<string> = EXCLUDED_GMAIL_SHA256) {
  const emails: string[] = []
  let relay = 0
  for (const email of new Set(input.map(s => s.trim().toLowerCase()))) {
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) || suppressed.has(email)) continue
    const [local, domain] = email.split('@')
    if (['scholarcal.com', 'example.com', 'mailinator.com'].includes(domain)) continue
    if (/^(app-review|testuserscholarcal)(\+.*)?$/.test(local)) continue
    if (domain === 'gmail.com' && excludedHashes.has(sha256(`${local.split('+')[0].replaceAll('.', '')}@gmail.com`))) continue
    if (domain === 'privaterelay.appleid.com') { relay++; continue }
    emails.push(email)
  }
  return { emails: emails.sort(), relay }
}

export function firstName(metadata?: Record<string, unknown> | null): string | null {
  for (const field of ['full_name', 'name', 'given_name', 'first_name']) {
    const value = metadata?.[field]
    if (typeof value !== 'string') continue
    const word = value.trim().split(/\s+/, 1)[0].normalize('NFC')
    if (!/^(?=.{2,30}$)\p{L}+(?:[-'’]\p{L}+)*$/u.test(word)) continue
    const lower = word.toLowerCase()
    if (new Set(lower).size === 1) continue
    if (word !== lower && word !== word.toUpperCase()) return word
    return lower.replace(/(^|[-'’])\p{L}/gu, part => part.toUpperCase())
  }
  return null
}

// Omit name for the literal approval template. Pass null for a recipient without a name.
export function compose(input: Issue, postal: string, token = 'PREVIEW', name?: string | null) {
  const issue = issueSchema.parse(input)
  if (name !== undefined) {
    const personalize = (value: string) => name
      ? value.replaceAll('{first_name}', () => name)
      : value.replace(/[ \t]*\{first_name\}/g, '')
    issue.headline = personalize(issue.headline)
    issue.intro = personalize(issue.intro)
    for (const section of issue.sections) section.body = personalize(section.body)
  }
  if (!postal.trim()) throw Error('Incomplete newsletter')
  const url = site + '/api/campaigns/unsubscribe?token=' + encodeURIComponent(token)
  const identity = 'ScholarCal · ' + replyTo + ' · ' + postal
  const text = [issue.headline, issue.intro, ...issue.sections.map(({ title, body, link }) =>
    [title, body, link && textLink(link)].filter(Boolean).join('\n')),
    issue.cta && textLink(issue.cta), issue.signoff, identity,
    'Unsubscribe from promotional emails — ' + url].filter(Boolean).join('\n\n')
  const html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"></head>
<body style="margin:0;background:#edf2fa;color:#182941;font:16px/1.55 Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(issue.preheader)}</div>
<div style="max-width:560px;margin:auto;background:white;padding:26px">
<div style="color:#26488a;font-size:19px;font-weight:bold"><img width="40" height="40" style="vertical-align:middle" src="${site}/icons/icon-192.png" alt=""> ScholarCal <span style="font-size:13px;color:#536380"> / ${escapeHtml(issue.month)}</span></div>
<h1 style="font-size:31px;line-height:1.15;margin:26px 0 12px">${escapeHtml(issue.headline)}</h1>
${htmlParagraphs(issue.intro)}
${issue.sections.map(({ title, body, link }) => `<div style="border-top:1px solid #dae3f2;padding:18px 0">
<h2 style="font-size:20px;margin:0">${escapeHtml(title)}</h2>${htmlParagraphs(body, '<p style="margin:6px 0 10px">')}
${link ? htmlLink(link) : ''}</div>`).join('')}
${issue.cta ? `<p>${htmlLink(issue.cta)}</p>` : ''}
${issue.signoff ? htmlParagraphs(issue.signoff) : ''}
<div style="background:#f2f6fc;padding:16px;color:#465570;font-size:13px">${escapeHtml(identity)}<br>
<a style="color:#254f92" href="${url}">Unsubscribe from promotional emails</a></div></div></body></html>`
  return { from: newsletterFrom(), reply_to: replyTo, subject: issue.subject, html, text,
    headers: { 'List-Unsubscribe': '<' + url + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }
}

type Mail = ReturnType<typeof compose>
export const sha = (value: string) => createHash('sha256').update(value).digest('hex')
export const digest = (mail: Mail) => sha(JSON.stringify(mail))
export function campaignKey(id: string, hash: string, test: boolean) {
  return test ? `newsletter:test:${id}:${hash}` : `newsletter:${id}`
}

export function approvalCode(id: string, mail: Mail, emails: string[], test?: string) {
  const mode = test ? 'test:' + test : 'all'
  const recipients = sha(JSON.stringify([...emails].sort()))
  const binding = sha(JSON.stringify([id, digest(mail), mode, emails.length, recipients]))
  return `${mode}:${emails.length}:${recipients}:${binding}`
}

export function approve(id: string, mail: Mail, postal: string, emails: string[], test?: string, code?: string) {
  if (!postal.trim()) throw Error('Set NEWSLETTER_POSTAL_ADDRESS')
  if (code !== approvalCode(id, mail, emails, test)) throw Error('Missing or incorrect --approve code. Prepare again.')
}

export class Rejected extends Error {}
interface Delivery {
  claim(tokenHash: string): Promise<boolean>
  suppressed(): Promise<boolean>
  send(message: Mail): Promise<string>
  finish(status: 'sent' | 'failed' | 'uncertain' | 'skipped', id?: string): Promise<void>
}

export async function deliver(issue: Issue, postal: string, io: Delivery, name: string | null = null) {
  const token = randomBytes(32).toString('base64url')
  const mail = compose(issue, postal, token, name)
  if (!await io.claim(sha(token))) return 'duplicate'
  if (await io.suppressed()) {
    await io.finish('skipped')
    return 'skipped'
  }
  let id: string
  try {
    id = await io.send(mail)
  } catch (error) {
    const status = error instanceof Rejected ? 'failed' : 'uncertain'
    await io.finish(status, undefined)
    return status
  }
  await io.finish('sent', id)
  return 'sent'
}
