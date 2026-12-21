import { describe, expect, it } from 'vitest'
import { SCHOLARCAL_AGENT_HANDOFF } from './agentSkillHandoff'

describe('ScholarCal agent skill handoff', () => {
  it('gives a user one safe, copyable instruction for any compatible agent', () => {
    expect(SCHOLARCAL_AGENT_HANDOFF).toContain('https://scholarcal.com/skill.md')
    expect(SCHOLARCAL_AGENT_HANDOFF).toContain('scoped API key')
    expect(SCHOLARCAL_AGENT_HANDOFF).toContain('ask me')
    expect(SCHOLARCAL_AGENT_HANDOFF).not.toMatch(/sc-[A-Za-z0-9_-]+/)
  })
})
