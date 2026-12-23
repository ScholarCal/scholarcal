import { createHash } from 'node:crypto'
import { resendOnce } from './resend'
import { afterEach, expect, it, vi } from 'vitest'
import december from '../../../docs/campaigns/newsletter/2026-12-update/issue.json'
import { DISCORD_INVITE_URL } from '../../brand/community'
import { EXCLUDED_GMAIL_SHA256, approvalCode, audience, approve, compose, digest, deliver, firstName } from './newsletter'

const issue = { ...december, headline: '<img onerror="oops">', intro: 'A&B' }
const address = '123 Test St'
const mail = compose(issue, address)
const emails = ['a@site.com']
const code = approvalCode(issue.id, mail, emails)
afterEach(() => { vi.unstubAllEnvs() })

it('defaults to the verified sending domain and keeps replies in Zoho', () => {
  vi.stubEnv('NEWSLETTER_FROM', undefined)
  const preview = compose(issue, address)
  expect(preview.from).toBe('ScholarCal <hello@send.scholarcal.com>')
  expect(preview.reply_to).toBe('hello@scholarcal.com')
  expect(digest({ ...preview, reply_to: 'other@scholarcal.com' })).not.toBe(digest(preview))
})

it.each(['scholarcal.com', 'send.scholarcal.com'])('binds approval to the configured sender at %s', domain => {
  vi.stubEnv('NEWSLETTER_FROM', undefined)
  const original = compose(issue, address)
  const from = `ScholarCal News <updates@${domain}>`
  vi.stubEnv('NEWSLETTER_FROM', from)
  const preview = compose(issue, address)
  expect(preview.from).toBe(from)
  expect(preview.reply_to).toBe('hello@scholarcal.com')
  expect(digest(preview)).not.toBe(digest(original))
})

it.each(['News <a@example.org>', 'News <a@x.scholarcal.com>', 'News <a@scholarcal.com.example.org>',
  'A <a@example.org>, B <b@scholarcal.com>', 'News\r\nBcc: <a@scholarcal.com>', '', 'a@scholarcal.com',
])('rejects invalid NEWSLETTER_FROM before preview or claim (%j)', async from => {
  vi.stubEnv('NEWSLETTER_FROM', from)
  expect(() => compose(issue, address)).toThrow(/NEWSLETTER_FROM/)
  const io = { claim: vi.fn(), suppressed: vi.fn(), send: vi.fn(), finish: vi.fn() }
  await expect(deliver(issue, address, io)).rejects.toThrow(/NEWSLETTER_FROM/)
  expect(io.claim).not.toHaveBeenCalled()
  expect(io.send).not.toHaveBeenCalled()
})

it('keeps all five December sections and the community invite', () => {
  expect(december.sections).toHaveLength(5)
  expect(mail.html).toContain(DISCORD_INVITE_URL)
})
it('filters global opt-outs, internal accounts, relay and duplicates', () => {
  const emails = [' EXCLUDED.Person@gmail.com ', 'a@mailinator.com', 'a@example.com', 'app-review@scholarcal.com',
    'hello@scholarcal.com', 'testuserscholarcal@gmail.com', 'excluded+tag@gmail.com', 'no@site.com',
    'a@privaterelay.appleid.com', 'Yes@site.com', 'yes@site.com', '']
  const excluded = new Set([createHash('sha256').update('excludedperson@gmail.com').digest('hex'), createHash('sha256').update('excluded@gmail.com').digest('hex')])
  expect(audience(emails, new Set(['no@site.com']), excluded)).toEqual({ emails: ['yes@site.com'], relay: 1 })
  expect(EXCLUDED_GMAIL_SHA256.size).toBe(2)
})
it('escapes markup and includes sender, postal address and unsubscribe in both formats', () => {
  expect(mail.html).toContain('&lt;img onerror=&quot;oops&quot;&gt;')
  expect(mail.html).toContain('A&amp;B')
  for (const body of [mail.html, mail.text]) {
    for (const value of [address, 'hello@scholarcal.com', '/api/campaigns/unsubscribe?token=']) expect(body).toContain(value)
  }
})
it('keeps the signoff in two paragraphs with the team on its own line', () => {
  const signoff = 'A\n\nCool regards,\nThe ScholarCal Team'
  const { html, text } = compose({ ...issue, signoff }, address)
  expect(html).toMatch(/<p>A<\/p>\s*<p>Cool regards,<br>The ScholarCal Team<\/p>/)
  expect(text).toContain(signoff)
})

it('escapes issue markup before formatting intro and section line breaks', () => {
  const intro = 'Welcome<br>\nback\n\nHello'
  const body = 'First\r\n\r\n<script>\r\nLast'
  const { html, text } = compose({ ...issue, intro, sections: [{ title: 'Update', body }] }, address)
  expect(html).toMatch(/<p>Welcome&lt;br&gt;<br>back<\/p>\s*<p>Hello<\/p>/)
  expect(html).toMatch(/<p[^>]*>First<\/p>\s*<p[^>]*>&lt;script&gt;<br>Last<\/p>/)
  expect(text).toContain(intro)
  expect(text).toContain(body)
})

it('requires approval of both bodies and a configured address', () => {
  for (const value of [undefined, 'wrong', digest(mail)]) expect(() => approve(issue.id, mail, address, emails, undefined, value)).toThrow()
  expect(() => approve(issue.id, mail, ' ', emails, undefined, code)).toThrow()
  expect(() => approve(issue.id, { ...mail, text: 'changed' }, address, emails, undefined, code)).toThrow()
  expect(() => approve(issue.id, mail, address, emails, undefined, code)).not.toThrow()
})
it.each([true, false])('never retries a claimed delivery (timeout %s)', async timeout => {
  const claim = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false)
  const send = vi.fn(async (_message: typeof mail) => { if (timeout) throw Error('timeout'); return 'id' })
  const finish = vi.fn()
  const io = { claim, send, finish, suppressed: async () => false }
  await deliver(issue, address, io)
  await deliver(issue, address, io)
  expect(send).toHaveBeenCalledTimes(1)
  const message = send.mock.calls[0][0]
  expect(message.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  const url = message.headers['List-Unsubscribe'].slice(1, -1)
  expect(message.text).toContain(url)
  expect(message.html).toContain(url)
  expect(finish).toHaveBeenCalledWith(timeout ? 'uncertain' : 'sent', timeout ? undefined : 'id')
})
it('rechecks opt-outs after claiming', async () => {
  const send = vi.fn()
  await deliver(issue, address, { claim: async () => true, suppressed: async () => true, send, finish: vi.fn() })
  expect(send).not.toHaveBeenCalled()
})

it('sends one Resend request with both headers and an issue-specific idempotency key', async () => {
  const request = vi.fn(async (_url: RequestInfo | URL, _options?: RequestInit) => Response.json({ id: 'accepted' }))
  expect(await resendOnce('fixture', 'newsletter:2026-12', 'a@site.com', mail, request)).toBe('accepted')
  expect(request).toHaveBeenCalledTimes(1)
  const [url, init] = request.mock.calls[0]
  expect(url).toBe('https://api.resend.com/emails')
  expect(JSON.parse(String(init?.body))).toEqual({ ...mail, to: ['a@site.com'] })
  expect(init?.headers).toHaveProperty('Idempotency-Key', expect.stringMatching(/^[a-f0-9]{64}$/))
})

it('does not retry a Resend server error', async () => {
  const request = vi.fn(async () => new Response(null, { status: 503 }))
  await expect(resendOnce('fixture', 'campaign', 'a@site.com', mail, request)).rejects.toThrow('Unknown outcome')
  expect(request).toHaveBeenCalledTimes(1)
})

it.each([
  ['  ethan risden ', 'Ethan'], ['I', null], ['x@y.com', null], ['José', 'José'],
  ["O'Neil", "O'Neil"], ['ANNE-MARIE', 'Anne-Marie'], ['McKay', 'McKay'],
  ['@ethan', null], ['aAa', null], ['a'.repeat(30) + 'b', null], ['李明', '李明'],
  ['<img onerror=x>', null],
])('validates the first word of %s', (full_name, expected) => {
  expect(firstName({ full_name })).toBe(expected)
})

it('uses the first usable auth field in order', () => {
  expect(firstName()).toBeNull()
  expect(firstName({ full_name: 'Ana Cruz', name: 'Ian' })).toBe('Ana')
  expect(firstName({ full_name: 4, name: 'Ian Lane', given_name: 'John' })).toBe('Ian')
  expect(firstName({ name: 'x@y.com', given_name: 'John', first_name: 'Jim' })).toBe('John')
  expect(firstName({ first_name: 'jim' })).toBe('Jim')
})

const greeting = { ...issue, headline: 'Hello {first_name}', intro: 'Happy holidays {first_name}!',
  sections: [{ title: 'News', body: 'Thanks {first_name}, welcome back.' }] }

it('escapes substituted names only in HTML', () => {
  const rendered = compose(greeting, address, 'PREVIEW', "<b>O'Neil</b>")
  expect(rendered.html).toContain('Happy holidays &lt;b&gt;O&#39;Neil&lt;/b&gt;!')
  expect(rendered.text).toContain("Happy holidays <b>O'Neil</b>!")
})

it('keeps literal approval content across named and fallback deliveries', async () => {
  const template = compose(greeting, address)
  expect(template.text).toContain('Happy holidays {first_name}!')
  const hash = digest(template)
  for (const name of ['José', null]) {
    const send = vi.fn(async (_message: typeof mail) => 'id')
    await deliver(greeting, address, { claim: async () => true, suppressed: async () => false, send, finish: vi.fn() }, name)
    const rendered = send.mock.calls[0][0]
    const suffix = name ? ' José' : ''
    for (const body of [rendered.html, rendered.text]) {
      expect(body).toContain('Hello' + suffix)
      expect(body).toContain('Happy holidays' + suffix + '!')
      expect(body).toContain('Thanks' + suffix + ', welcome back.')
      expect(body).not.toContain('{first_name}')
    }
    expect(digest(compose(greeting, address))).toBe(hash)
  }
})
