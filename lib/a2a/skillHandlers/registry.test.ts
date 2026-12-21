import { describe, expect, it } from 'vitest'
import { getSkillHandler } from './registry'

describe('getSkillHandler', () => {
  it.each([
    'schedule_meeting',
    'share_availability',
    'reschedule',
    'cancel',
    'delegate_task',
  ] as const)('TC-A2A-11: returns a handler whose skill matches "%s"', (skill) => {
    const handler = getSkillHandler(skill)
    expect(handler.skill).toBe(skill)
    expect(typeof handler.handle).toBe('function')
  })
})
