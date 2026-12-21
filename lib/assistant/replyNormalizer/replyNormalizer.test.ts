import { describe, expect, it } from 'vitest'
import brokenReplies from './fixtures/brokenReplies.json'
import {
  ModelReplyNormalizer,
  NO_INTENT_CHECK,
  type NormalizedModelReply,
  type ReplyDraft,
  type ReplyNormalizationStep,
} from './replyNormalizer'
import { createScheduleReplyNormalizer } from './scheduleReplyNormalizer'

// AST-012. Every saved reply runs through the real steps with no model call.
// A reply that breaks in production is added to fixtures/brokenReplies.json.
type SavedReply = { name: string; raw: string; expect: NormalizedModelReply }

const normalizer = createScheduleReplyNormalizer()

describe('saved model replies (AST-012)', () => {
  it.each(brokenReplies as SavedReply[])('$name', ({ raw, expect: expected }) => {
    expect(normalizer.normalize(raw)).toEqual(expected)
  })
})

describe('what a normalized reply guarantees (AST-012)', () => {
  it.each(brokenReplies as SavedReply[])('never shows raw JSON to the owner: $name', ({ raw }) => {
    const reply = normalizer.normalize(raw)
    if (reply.status === 'unreadable') expect(reply.assistantMessage).not.toMatch(/[{}]|assistant_message/)
  })

  it('a cut-off reply can never carry an action', () => {
    for (const cut of [20, 60, 90, 120]) {
      const whole = '{"assistant_message":"Moving your dentist visit to 3 PM.","intent":{"action":"update","event_id":"abc","start":"2026-11-24T15:00:00"}}'
      const reply = normalizer.normalize(whole.slice(0, cut))
      expect(reply.intent).toBeNull()
    }
  })

  it('is deterministic', () => {
    const raw = '```json\n{"assistant_message":"Hi","intent":{"action":"greet",}}\n```'
    expect(normalizer.normalize(raw)).toEqual(normalizer.normalize(raw))
  })
})

describe('ModelReplyNormalizer (AST-012)', () => {
  it('runs injected steps in order, so a new repair is a new step', () => {
    const seen: string[] = []
    const step = (name: string): ReplyNormalizationStep => ({
      name,
      apply(draft: ReplyDraft) {
        seen.push(name)
        return draft
      },
    })
    new ModelReplyNormalizer([step('first'), step('second')]).normalize('hello')
    expect(seen).toEqual(['first', 'second'])
  })

  it('with no steps reports plain text as unreadable prose', () => {
    expect(new ModelReplyNormalizer([]).normalize(' hello ')).toEqual({
      status: 'unreadable', assistantMessage: 'hello', intent: null, repairs: [], intentCheck: NO_INTENT_CHECK,
    })
  })
})

describe('conflict override beside the intent (AST-020)', () => {
  it('TC-AST-020-15: reads override_conflicts / override_reason from the envelope and leaves the intent alone', () => {
    const reply = normalizer.normalize(JSON.stringify({
      assistant_message: 'Keeping 12–3 for study even though it overlaps your class.',
      intent: { action: 'greet' },
      override_conflicts: true,
      override_reason: 'it can overlap',
    }))
    expect(reply.conflictOverride).toEqual({ reason: 'it can overlap' })
    expect(reply.intent).toEqual({ action: 'greet' })
  })

  it('TC-AST-020-16: no claim when the field is missing or not exactly true', () => {
    expect(normalizer.normalize(JSON.stringify({ assistant_message: 'Hi', intent: { action: 'greet' } })).conflictOverride).toBeUndefined()
    expect(normalizer.normalize(JSON.stringify({ assistant_message: 'Hi', intent: { action: 'greet' }, override_conflicts: 'yes', override_reason: 'x y' })).conflictOverride).toBeUndefined()
  })
})
