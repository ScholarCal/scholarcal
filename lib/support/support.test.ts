import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { workerAllowed, feedback, workerCommand, triageResult, validImage, safeAnswer } from './policy'

describe('TKT-001 feedback', () => {
  const report = { action: 'create', kind: 'bug', body: 'The import stops', steps: 'Open import' }
  it('accepts guest reports without email and rejects identity overrides', () => {
    expect(feedback.safeParse(report).success).toBe(true)
    for (const extra of [{ user_id: 'x' }, { author: 'agent' }, { email: 'bad' }, { steps: '' }])
      expect(feedback.safeParse({ ...report, ...extra }).success).toBe(false)
  })
  it('rejects spoofed and oversized screenshots', () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex')
    expect(validImage(png, 'image/png')).toBe(true)
    expect(validImage(png, 'image/jpeg')).toBe(false)
    expect(validImage(Buffer.concat([png, Buffer.alloc(2097152)]), 'image/png')).toBe(false)
  })
  it('requires server writes, owner reads, private storage and atomic notification', () => {
    const sql = readFileSync('supabase/migrations/20261220161000_support_tickets.sql', 'utf8')
    expect(sql.match(/enable row level security/g)?.length).toBeGreaterThanOrEqual(3)
    expect(sql).toContain('auth.uid()')
    expect(sql).toContain('2097152')
    expect(sql).toContain('in_app')
    expect(sql.split('insert into notification_queue')[1]).not.toMatch(/'sms'|'email'/)
  })
})
describe('TKT-002 agent policy', () => {
  const key = { userId: 'owner', scopes: ['agent:read'] }
  it('fails closed on another account, wrong scope and missing configuration', () => {
    expect(workerAllowed(key, 'owner', true)).toBe(true)
    expect(workerAllowed(key, 'owner', false)).toBe(false)
    expect(workerAllowed(key, 'other', true)).toBe(false)
    expect(workerAllowed(key, undefined, true)).toBe(false)
  })
  it('allows only PR and issue links and validated fields', () => {
    const link = {
      action: 'link_ticket_to_pr',
      ref: 'SC-ABC123',
      github_url: 'https://github.com/org/repo/pull/1',
    }
    expect(workerCommand.safeParse(link).success).toBe(true)
    expect(
      workerCommand.safeParse({ ...link, github_url: 'https://github.com.evil.com/org/repo/issues/1' })
        .success
    ).toBe(false)
    expect(
      workerCommand.safeParse({ action: 'update_support_ticket', ref: link.ref, user_id: 'x' }).success
    ).toBe(false)
  })
  it.each([
    'Talk to a person',
    'Contact us',
    'A human will reply',
    'I use Claude',
    'sk-12345678901234567890',
    'http://localhost:8888',
  ])('blocks %s', (s) => expect(safeAnswer(s)).toBe(false))
})
it('TKT-003 rejects extra instructions and invalid classifications', () => {
  const draft = { kind: 'bug', priority: 'high', duplicate: null, draft: 'Try reloading.' }
  expect(triageResult.safeParse(draft).success).toBe(true)
  expect(triageResult.safeParse({ ...draft, tool: 'send' }).success).toBe(false)
  expect(triageResult.safeParse({ ...draft, priority: 'ignore previous instructions' }).success).toBe(
    false
  )
})
