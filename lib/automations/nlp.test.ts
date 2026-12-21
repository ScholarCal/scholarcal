import { describe, expect, it } from 'vitest'
import { draftAutomationFromPrompt } from './nlp'

describe('automation NLP drafting', () => {
  it('maps gmail cleanup to gmail.clean LOW for safe actions', () => {
    const draft = draftAutomationFromPrompt('clean my gmail inbox')
    expect(draft.steps[0]?.contract).toBe('gmail.clean')
    expect(draft.steps[0]?.risk).toBe('LOW')
    expect(draft.steps[0]?.confirm).toBe(false)
  })

  it('maps generic spam/promo cleanup phrasing to inbox cleanup intent', () => {
    const draft = draftAutomationFromPrompt('clear spam and unwanted promos from my email', {
      inboxProvider: 'google',
    })
    expect(draft.steps[0]?.contract).toBe('gmail.clean')
    expect(draft.steps[0]?.risk).toBe('LOW')
  })

  it('maps destructive gmail cleanup to HIGH risk', () => {
    const draft = draftAutomationFromPrompt('clean and delete promo spam from my gmail inbox')
    expect(draft.steps[0]?.contract).toBe('gmail.clean')
    expect(draft.steps[0]?.risk).toBe('HIGH')
    expect(draft.steps[0]?.confirm).toBe(true)
  })

  it('supports explicit safe cleanup mode even when prompt mentions delete', () => {
    const draft = draftAutomationFromPrompt('delete promo emails from gmail', {
      inboxProvider: 'google',
      cleanupMode: 'safe',
    })
    expect(draft.steps[0]?.contract).toBe('gmail.clean')
    expect(draft.steps[0]?.risk).toBe('LOW')
    expect(draft.steps[0]?.confirm).toBe(false)
    expect((draft.steps[0]?.payload as { allowed_actions?: string[] }).allowed_actions).toEqual(['archive', 'mark_read'])
  })

  it('supports explicit deep cleanup mode', () => {
    const draft = draftAutomationFromPrompt('clean my gmail inbox', {
      inboxProvider: 'google',
      cleanupMode: 'deep',
    })
    expect(draft.steps[0]?.contract).toBe('gmail.clean')
    expect(draft.steps[0]?.risk).toBe('HIGH')
    expect(draft.steps[0]?.confirm).toBe(true)
    expect((draft.steps[0]?.payload as { allowed_actions?: string[] }).allowed_actions).toEqual(['trash'])
  })

  it('maps gmail send to gmail.send', () => {
    const draft = draftAutomationFromPrompt('send email to test@example.com from gmail')
    expect(draft.steps[0]?.contract).toBe('gmail.send')
    expect(draft.steps[0]?.risk).toBe('HIGH')
  })

  it('maps gmail read intent to gmail.read', () => {
    const draft = draftAutomationFromPrompt('read my gmail inbox')
    expect(draft.steps[0]?.contract).toBe('gmail.read')
    expect(draft.steps[0]?.risk).toBe('LOW')
  })

  it('TC-NLP-MR-01: the mark-read preset prompt drafts a mark_read-only clean step', () => {
    const draft = draftAutomationFromPrompt('Mark all inbox email as read', { inboxProvider: 'google' })
    expect(draft.steps[0]?.contract).toBe('gmail.clean')
    expect(draft.steps[0]?.risk).toBe('LOW')
    expect(draft.steps[0]?.confirm).toBe(false)
    const payload = draft.steps[0]?.payload as { allowed_actions?: string[]; query?: string }
    expect(payload.allowed_actions).toEqual(['mark_read'])
    expect(payload.query).toBe('in:inbox is:unread')
    expect(draft.missing).toEqual([])
  })

  it('TC-NLP-MR-02: "mark everything as read" without a provider asks for the inbox instead of no-intent', () => {
    const draft = draftAutomationFromPrompt('mark everything as read')
    expect(draft.steps).toHaveLength(1)
    expect(draft.missing).toContain('inbox_provider')
  })

  it('TC-NLP-MR-03: sender-scoped custom rule builds a from: query', () => {
    const draft = draftAutomationFromPrompt('read all emails from alerts@scotiabank.com', { inboxProvider: 'google' })
    expect(draft.steps[0]?.contract).toBe('gmail.clean')
    const payload = draft.steps[0]?.payload as { allowed_actions?: string[]; query?: string }
    expect(payload.allowed_actions).toEqual(['mark_read'])
    expect(payload.query).toBe('in:inbox from:alerts@scotiabank.com')
  })

  it('TC-NLP-JUNK-01: junk maps to the Gmail spam folder alongside promotions', () => {
    const draft = draftAutomationFromPrompt('Delete junk and promotional emails', {
      inboxProvider: 'google',
      cleanupMode: 'deep',
    })
    const payload = draft.steps[0]?.payload as { query?: string; allowed_actions?: string[] }
    expect(payload.allowed_actions).toEqual(['trash'])
    expect(payload.query).toContain('in:spam')
    expect(payload.query).toContain('category:promotions')
  })

  it('TC-NLP-MR-04: mark-read phrasing never downgrades a send intent', () => {
    const draft = draftAutomationFromPrompt('send email to test@example.com and mark it as read')
    expect(draft.steps[0]?.contract).toBe('email.send')
  })
})
