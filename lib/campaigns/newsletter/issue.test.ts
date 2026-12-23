import { expect, it } from 'vitest'
import { approvalCode, approve, campaignKey, compose, digest } from './newsletter'

const postal = '123 Test Ave'
const issue = {
  id: '2026-12-christmas', month: '2026-12', subject: 'December', preheader: '<Preview>',
  headline: 'Hello', intro: 'Welcome', sections: [{ title: '<Title>', body: '<Body>' }],
  cta: { label: '<Open>', url: 'https://scholarcal.com/?a=1&b=2' }, signoff: '<Team>',
}
const a = 'a@site.com'
const b = 'b@site.com'
const preview = () => compose(issue, postal)

it('rejects a test approval for broadcast even with the same recipient', () => {
  const code = approvalCode(issue.id, preview(), [a], a)
  expect(code).toContain('test:' + a + ':1:')
  expect(() => approve(issue.id, preview(), postal, [a], a, code)).not.toThrow()
  expect(() => approve(issue.id, preview(), postal, [a], undefined, code)).toThrow()
})
it('rejects a different test mailbox', () => {
  const code = approvalCode(issue.id, preview(), [a], a)
  expect(() => approve(issue.id, preview(), postal, [b], b, code)).toThrow()
})
it('rejects changed recipients, count or slug but accepts reordered recipients', () => {
  const code = approvalCode(issue.id, preview(), [b, a])
  expect(code).toContain('all:2:')
  for (const emails of [[a], [a, 'c@site.com']])
    expect(() => approve(issue.id, preview(), postal, emails, undefined, code)).toThrow()
  expect(() => approve('another', preview(), postal, [a, b], undefined, code)).toThrow()
  expect(() => approve(issue.id, preview(), postal, [a, b], undefined, code)).not.toThrow()
})
it('keeps independent ledgers within December, including identical copy', () => {
  const hash = digest(preview())
  for (const test of [true, false]) {
    expect(campaignKey(issue.id, hash, test)).not.toBe(campaignKey('2026-12-recap', hash, test))
  }
})
it.each(['ab', 'A/b', 'a'.repeat(61)])('rejects invalid slug %s', id => {
  expect(() => compose({ ...issue, id }, postal)).toThrow()
})
it.each([0, 9])('rejects %i sections', count => {
  expect(() => compose({ ...issue, sections: Array(count).fill(issue.sections[0]) }, postal)).toThrow()
})
it.each(['http://scholarcal.com', 'https://scholarcal.com.evil.org', 'https://discord.gg@evil.org', 'javascript:alert(1)'])('rejects %s in both link slots', url => {
  const link = { label: 'Open', url }
  expect(() => compose({ ...issue, cta: link }, postal)).toThrow()
  expect(() => compose({ ...issue, sections: [{ ...issue.sections[0], link }] }, postal)).toThrow()
})
it('escapes flexible fields and preserves mandatory footer without optional fields', () => {
  expect(preview().subject).toBe(issue.subject)
  for (const field of ['Preview', 'Title', 'Body', 'Open', 'Team']) expect(preview().html).toContain('&lt;' + field + '&gt;')
  expect(preview().html).toContain('?a=1&amp;b=2')
  const minimal = compose({ ...issue, cta: undefined, signoff: undefined }, postal)
  for (const body of [minimal.html, minimal.text]) {
    for (const value of [postal, 'hello@scholarcal.com', '/api/campaigns/unsubscribe?token=']) expect(body).toContain(value)
  }
  expect(() => compose(issue, '')).toThrow()
  expect(() => compose({ ...issue, subject: 'Hi\nBcc: bad' }, postal)).toThrow()
})

it('accepts eight sections and all approved hosts', () => {
  const hosts = ['scholarcal.com', 'discord.gg', 'testflight.apple.com', 'apps.apple.com', 'chromewebstore.google.com']
  const sections = Array.from({ length: 8 }, (_, i) => ({
    ...issue.sections[0], link: { label: 'Visit', url: 'https://' + hosts[i % hosts.length] + '/learn' },
  }))
  const mail = compose({ ...issue, sections }, postal)
  for (const { link } of sections) {
    expect(mail.html).toContain(link.url)
    expect(mail.text).toContain(link.url)
  }
})
it.each(['from', 'reply_to', 'postal', 'unsubscribe'])('rejects issue overrides for %s', key => {
  expect(() => compose({ ...issue, [key]: 'override' }, postal)).toThrow()
})
