import { describe, expect, it } from 'vitest'
import {
  acceptModelConflictOverride,
  buildConflictOverrideRecord,
  everyCreateStepApproved,
  isConflictProposalTurn,
  proposalMatchesTurn,
  readModelConflictOverride,
  stripServerOnlyStepParams,
  withConflictOverride,
} from './conflictOverride'

// The owner's conversation of Dec 10 2026 (iPhone, Ask ScholarCal), verbatim.
const OWNER_REFUSAL = 'I prepared this schedule, but it clashes with your calendar:\n'
  + '• Study — Thursday, December 10, 12:00 PM–3:00 PM\n'
  + '• Gym — Thursday, December 10, 3:00 PM–4:00 PM\n\n'
  + '“Study” (Thursday, December 10, 12:00 PM–3:00 PM) overlaps “Data Strc Algrthm Anlys Python” (2:00 PM–3:50 PM) and “Data Structures & Algorithms Analysis Python” (2:00 PM–3:50 PM).\n\n'
  + 'Nothing has been added. Tell me a different time for it, or ask me to schedule it anyway.'
const OWNER_HISTORY = [
  { role: 'user', content: 'plan studying and gym this afternoon' },
  { role: 'assistant', content: 'Sure — how long should each take?' },
  { role: 'user', content: 'ignore classes, theres no classes, it can overlap' },
  { role: 'assistant', content: 'Got it—I’ll plan studying and gym for this afternoon and won’t treat the classes as a constraint. How long do you want to study?' },
]

describe('AST-020 the model reports the owner approved overlaps', () => {
  it('TC-AST-020-01: reads override_conflicts + override_reason from the reply envelope', () => {
    expect(readModelConflictOverride({ override_conflicts: true, override_reason: ' it can overlap ' })).toEqual({ reason: 'it can overlap' })
    expect(readModelConflictOverride({ override_conflicts: true })).toBeNull()
    expect(readModelConflictOverride({ override_conflicts: 'true', override_reason: 'it can overlap' })).toBeNull()
    expect(readModelConflictOverride({ override_reason: 'it can overlap' })).toBeNull()
    expect(readModelConflictOverride(null)).toBeNull()
  })

  it('TC-AST-020-02: honours an instruction quoted from the owner\'s open request ("3 hours" after "ignore classes … it can overlap")', () => {
    expect(acceptModelConflictOverride({ reason: 'ignore classes, theres no classes, it can overlap' }, '3 hours', OWNER_HISTORY))
      .toBe('ignore classes, theres no classes, it can overlap')
    expect(acceptModelConflictOverride({ reason: '“it can overlap”' }, '3 hours', OWNER_HISTORY)).toBe('“it can overlap”')
  })

  it('TC-AST-020-03: honours an approval quoted from the owner\'s latest message after the clash', () => {
    const history = [...OWNER_HISTORY, { role: 'user', content: '3 hours' }, { role: 'assistant', content: OWNER_REFUSAL }]
    expect(acceptModelConflictOverride({ reason: 'looks good' }, 'looks good', history)).toBe('looks good')
    expect(acceptModelConflictOverride({ reason: 'schedule it' }, 'schedule it', history)).toBe('schedule it')
  })

  it('TC-AST-020-04: refuses words the owner did not write in this request', () => {
    const afterClash = [...OWNER_HISTORY, { role: 'user', content: '3 hours' }, { role: 'assistant', content: OWNER_REFUSAL }]
    // Invented by the model.
    expect(acceptModelConflictOverride({ reason: 'the user is fine with overlaps' }, 'looks good', afterClash)).toBeNull()
    // The assistant's own words.
    expect(acceptModelConflictOverride({ reason: 'ask me to schedule it anyway' }, 'ok', afterClash)).toBeNull()
    // From before the clash: the clash reply closed that request.
    expect(acceptModelConflictOverride({ reason: 'it can overlap' }, 'what time is the gym?', afterClash)).toBeNull()
    // From an earlier, finished request.
    const finished = [
      { role: 'user', content: 'add gym at 5, it can overlap' },
      { role: 'assistant', content: 'Done — “Gym” is on your calendar.' },
    ]
    expect(acceptModelConflictOverride({ reason: 'it can overlap' }, 'plan studying tomorrow afternoon', finished)).toBeNull()
    expect(acceptModelConflictOverride({ reason: 'k' }, 'k', [])).toBeNull()
    expect(acceptModelConflictOverride(null, 'looks good', afterClash)).toBeNull()
  })

  it('TC-AST-020-05: recognises the server\'s own clash replies (old and new templates) and the batch they named', () => {
    expect(isConflictProposalTurn(OWNER_REFUSAL)).toBe(true)
    expect(isConflictProposalTurn('I prepared this schedule. You said overlapping is fine, so I kept these times even though they clash with your calendar:\n• Study')).toBe(true)
    expect(isConflictProposalTurn('I found open time and prepared this schedule:\n• Study')).toBe(false)
    const steps = [
      { action: 'create_event', params: { title: 'Study' } },
      { action: 'create_event', params: { title: 'Gym' } },
    ]
    expect(proposalMatchesTurn(steps, OWNER_REFUSAL)).toBe(true)
    expect(proposalMatchesTurn([{ action: 'create_event', params: { title: 'Dentist' } }], OWNER_REFUSAL)).toBe(false)
  })
})

describe('override record on step params', () => {
  it('sets force plus who approved, the quoted words and what it overlaps; keeps an earlier approval', () => {
    const record = buildConflictOverrideRecord('model', [{ title: 'DSA', start: '2026-12-10T19:00:00Z', end: '2026-12-10T20:50:00Z', provider: 'local' }], new Date('2026-12-10T14:21:00Z'), 'it can overlap')
    const params = withConflictOverride({ title: 'Study' }, record)
    expect(params).toEqual({
      title: 'Study',
      force: true,
      conflict_override: {
        approved: true,
        source: 'model',
        approved_at: '2026-12-10T14:21:00.000Z',
        reason: 'it can overlap',
        conflicts: [{ title: 'DSA', start: '2026-12-10T19:00:00Z', end: '2026-12-10T20:50:00Z' }],
      },
    })
    expect(withConflictOverride(params, buildConflictOverrideRecord('button', []))).toBe(params)
    expect(everyCreateStepApproved([{ action: 'create_event', params }])).toBe(true)
    expect(everyCreateStepApproved([{ action: 'create_event', params: { title: 'Gym', force: true } }])).toBe(false)
  })

  it('strips a model-supplied conflict_override so only the server can record an approval', () => {
    expect(stripServerOnlyStepParams({ title: 'Study', conflict_override: { approved: true } })).toEqual({ title: 'Study' })
  })
})
