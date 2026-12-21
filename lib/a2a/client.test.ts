import { describe, expect, it } from 'vitest'
import { parsePeerAgentCard, retryDelayMinutes } from './client'

describe('A2A outbound client helpers', () => {
  it('accepts a same-origin Clawdentity schedule_meeting card', () => {
    expect(parsePeerAgentCard('https://peer.example', {
      protocolVersion: '0.3.0', name: 'Peer', description: 'Peer agent',
      url: 'https://peer.example/api/a2a', version: '1.0.0',
      capabilities: { streaming: false, pushNotifications: false },
      defaultInputModes: ['application/json'], defaultOutputModes: ['application/json'],
      securitySchemes: { clawdentity: { type: 'http', scheme: 'Claw' } },
      security: [{ clawdentity: [] }],
      skills: [{ id: 'schedule_meeting', name: 'Schedule', description: 'Schedule', tags: ['calendar'] }],
    }).url).toBe('https://peer.example/api/a2a')
  })

  it('rejects cross-origin endpoints and cards without the skill/auth scheme', () => {
    expect(() => parsePeerAgentCard('https://peer.example', { url: 'https://evil.example/api/a2a' })).toThrow()
    expect(() => parsePeerAgentCard('https://peer.example', { url: 'https://peer.example/api/a2a', skills: [] })).toThrow()
  })

  it('uses bounded retry delays', () => {
    expect([0, 1, 2, 3, 8].map(retryDelayMinutes)).toEqual([1, 2, 5, 15, 30])
  })
})
