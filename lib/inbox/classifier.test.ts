import { describe, expect, it } from 'vitest'
import {
  classifyTier1,
  buildClassifierPrompt,
  parseTier2Response,
  type EmailForClassification,
  type ClassifierContext,
} from './classifier'

function makeEmail(overrides: Partial<EmailForClassification> = {}): EmailForClassification {
  return {
    fromEmail: 'sender@example.com',
    fromName: 'Sender',
    subject: 'Hello',
    snippet: 'Some email content',
    labels: [],
    hasAttachments: false,
    importance: 'normal',
    ...overrides,
  }
}

function makeContext(overrides: Partial<ClassifierContext> = {}): ClassifierContext {
  return {
    knownContactEmails: new Set<string>(),
    frequentSenderEmails: new Set<string>(),
    ...overrides,
  }
}

describe('classifyTier1', () => {
  it('TC-CL-01: newsletter email with "unsubscribe" → marketing', () => {
    const result = classifyTier1(
      makeEmail({ snippet: 'Click here to unsubscribe from our mailing list' }),
      makeContext()
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('marketing')
    expect(result!.suggestedAction).toBe('archive')
    expect(result!.tier).toBe(1)
  })

  it('TC-CL-02: calendar invite with "invitation:" → scheduling', () => {
    const result = classifyTier1(
      makeEmail({ subject: 'Invitation: Team standup @ 10am' }),
      makeContext()
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('scheduling')
    expect(result!.suggestedAction).toBe('schedule')
  })

  it('TC-CL-03: "please review" → action_required', () => {
    const result = classifyTier1(
      makeEmail({ snippet: 'Please review the attached document before EOD' }),
      makeContext()
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('action_required')
    expect(result!.suggestedAction).toBe('review')
  })

  it('TC-CL-04: high importance → action_required', () => {
    const result = classifyTier1(
      makeEmail({ importance: 'high', snippet: 'Just checking in' }),
      makeContext()
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('action_required')
    expect(result!.reasoning).toBe('Marked high importance.')
  })

  it('TC-CL-05: high importance from frequent sender → priorityScore 0.9', () => {
    const result = classifyTier1(
      makeEmail({ importance: 'high', fromEmail: 'boss@work.com' }),
      makeContext({ frequentSenderEmails: new Set(['boss@work.com']) })
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('action_required')
    expect(result!.priorityScore).toBe(0.9)
  })

  it('TC-CL-06: known frequent sender without keywords → informational with priority 0.6', () => {
    const result = classifyTier1(
      makeEmail({ fromEmail: 'colleague@work.com', snippet: 'Here is the report' }),
      makeContext({ frequentSenderEmails: new Set(['colleague@work.com']) })
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('informational')
    expect(result!.priorityScore).toBe(0.6)
    expect(result!.suggestedAction).toBe('review')
  })

  it('TC-CL-07: social notification from LinkedIn → social', () => {
    const result = classifyTier1(
      makeEmail({ fromEmail: 'notifications@linkedin.com', snippet: 'You have a new connection' }),
      makeContext()
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('social')
    expect(result!.suggestedAction).toBe('archive')
  })

  it('TC-CL-08: CATEGORY_SOCIAL label → social', () => {
    const result = classifyTier1(
      makeEmail({ labels: ['CATEGORY_SOCIAL'] }),
      makeContext()
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('social')
  })

  it('TC-CL-09: forum email with CATEGORY_FORUMS label → forums', () => {
    const result = classifyTier1(
      makeEmail({ labels: ['CATEGORY_FORUMS'] }),
      makeContext()
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('forums')
    expect(result!.priorityScore).toBe(0.2)
  })

  it('TC-CL-10: ambiguous email → returns null (needs Tier 2)', () => {
    const result = classifyTier1(
      makeEmail({ subject: 'Quick question', snippet: 'Hey, can we chat later?' }),
      makeContext()
    )
    expect(result).toBeNull()
  })

  it('TC-CL-11: empty subject and snippet → no crash, returns null', () => {
    const result = classifyTier1(
      makeEmail({ subject: null, snippet: '' }),
      makeContext()
    )
    expect(result).toBeNull()
  })

  it('TC-CL-12: scheduling from known contact → priorityScore 0.8', () => {
    const result = classifyTier1(
      makeEmail({ subject: 'Meeting request: project sync', fromEmail: 'known@example.com' }),
      makeContext({ knownContactEmails: new Set(['known@example.com']) })
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('scheduling')
    expect(result!.priorityScore).toBe(0.8)
  })

  it('TC-CL-13: CATEGORY_PROMOTIONS label → marketing', () => {
    const result = classifyTier1(
      makeEmail({ labels: ['CATEGORY_PROMOTIONS'] }),
      makeContext()
    )
    expect(result).not.toBeNull()
    expect(result!.category).toBe('marketing')
    expect(result!.priorityScore).toBe(0.1)
  })
})

describe('buildClassifierPrompt', () => {
  it('TC-CL-14: contains sender info, subject, and snippet', () => {
    const prompt = buildClassifierPrompt(
      makeEmail({ fromName: 'Alice', fromEmail: 'alice@co.com', subject: 'Re: Budget', snippet: 'Looks good' }),
      makeContext()
    )
    expect(prompt).toContain('Alice')
    expect(prompt).toContain('alice@co.com')
    expect(prompt).toContain('Re: Budget')
    expect(prompt).toContain('Looks good')
  })

  it('TC-CL-15: includes relationship context', () => {
    const promptFrequent = buildClassifierPrompt(
      makeEmail({ fromEmail: 'a@b.com' }),
      makeContext({ frequentSenderEmails: new Set(['a@b.com']) })
    )
    expect(promptFrequent).toContain('frequent contact')

    const promptKnown = buildClassifierPrompt(
      makeEmail({ fromEmail: 'a@b.com' }),
      makeContext({ knownContactEmails: new Set(['a@b.com']) })
    )
    expect(promptKnown).toContain('known contact')

    const promptUnknown = buildClassifierPrompt(
      makeEmail({ fromEmail: 'a@b.com' }),
      makeContext()
    )
    expect(promptUnknown).toContain('unknown')
  })
})

describe('parseTier2Response', () => {
  it('TC-CL-16: valid JSON → correct ClassificationResult', () => {
    const response = '{"category":"informational","priorityScore":0.5,"suggestedAction":"review","reasoning":"General info"}'
    const result = parseTier2Response(response)
    expect(result).not.toBeNull()
    expect(result!.category).toBe('informational')
    expect(result!.priorityScore).toBe(0.5)
    expect(result!.suggestedAction).toBe('review')
    expect(result!.tier).toBe(2)
  })

  it('TC-CL-17: invalid JSON → null', () => {
    expect(parseTier2Response('not json at all')).toBeNull()
  })

  it('TC-CL-18: invalid category → null', () => {
    const response = '{"category":"spam","priorityScore":0.5,"suggestedAction":"archive","reasoning":"x"}'
    expect(parseTier2Response(response)).toBeNull()
  })

  it('TC-CL-19: clamps priorityScore to [0, 1]', () => {
    const response = '{"category":"other","priorityScore":5.0,"suggestedAction":"none","reasoning":"x"}'
    const result = parseTier2Response(response)
    expect(result).not.toBeNull()
    expect(result!.priorityScore).toBe(1)
  })
})
