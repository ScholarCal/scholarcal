import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_CONSENT_VERSION, AI_DATA_RECIPIENTS } from '../../../lib/privacy/aiDisclosure'
import { aiRequestRefusal, forgetAiConsent, isAiRequest, needsAiPermission, readAiConsent, restoreAiConsent, setAiConsent } from './aiPermission'

const saved = new Map<string, string>()
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

beforeEach(() => {
  saved.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  })
  forgetAiConsent()
})
afterEach(() => vi.unstubAllGlobals())

describe('AI permission on the iPhone (IOS-028)', () => {
  it('TC-IOS-028-01: asks once: not while loading, not after an answer, again only for a new list', () => {
    expect(needsAiPermission(null)).toBe(false)
    expect(needsAiPermission({})).toBe(true)
    expect(needsAiPermission({ ai_data_consent: 'granted', ai_data_consent_version: AI_CONSENT_VERSION })).toBe(false)
    expect(needsAiPermission({ ai_data_consent: 'granted', ai_data_consent_version: AI_CONSENT_VERSION - 1 })).toBe(true)
    expect(needsAiPermission({ ai_data_consent: 'declined', ai_data_consent_version: AI_CONSENT_VERSION - 1 })).toBe(false)
    expect(readAiConsent({ ai_data_consent: 'something' })).toBeNull()
  })

  it('TC-IOS-028-02: nothing that reaches an AI company leaves the phone before a yes', () => {
    for (const path of ['/api/assistant/schedule', '/api/assistant/attachments', '/api/voice/transcribe', '/api/meetings/start', '/api/meetings/transcribe-token', '/api/meetings/abc/process', '/api/meetings/youtube/summary', '/api/meetings/youtube/playlist/summary']) {
      expect(aiRequestRefusal(path, 'POST'), path).not.toBeNull()
    }
    setAiConsent('u1', 'declined')
    expect(aiRequestRefusal('/api/assistant/schedule', 'POST')?.message).toContain('AI features are off')
    setAiConsent('u1', 'granted')
    expect(aiRequestRefusal('/api/assistant/schedule', 'POST')).toBeNull()
  })

  it('TC-IOS-028-03: calendar, tasks, notes, saved chats and stopping a recording work without AI', () => {
    for (const [path, method] of [['/api/events', 'POST'], ['/api/notes', 'POST'], ['/api/settings', 'PATCH'], ['/api/assistant/history?limit=200', 'GET'], ['/api/meetings/abc/stop', 'POST'], ['/api/meetings/abc/audio', 'POST']]) {
      expect(isAiRequest(path, method), path).toBe(false)
    }
  })

  it('TC-IOS-028-04: an offline launch keeps this account’s answer and never another account’s', () => {
    setAiConsent('u1', 'granted')
    forgetAiConsent()
    restoreAiConsent('u2')
    expect(aiRequestRefusal('/api/assistant/schedule', 'POST')).not.toBeNull()
    restoreAiConsent('u1')
    expect(aiRequestRefusal('/api/assistant/schedule', 'POST')).toBeNull()
  })

  it('TC-IOS-028-05: the screen names each company with both answers, comes before the intro and hides the tab bar', () => {
    expect(AI_DATA_RECIPIENTS.map((company) => company.name)).toEqual(['OpenAI', 'ElevenLabs', 'Anthropic', 'Supadata'])
    const screen = read('mobile/src/screens/AiPermissionScreen.tsx')
    for (const text of ['<AiRecipients />', "answer('granted')", "answer('declined')", '/privacy']) expect(screen).toContain(text)
    const app = read('mobile/src/App.tsx')
    expect(app.indexOf('if (showingAiPermission)')).toBeGreaterThan(app.indexOf('if (!user) return <SignIn'))
    expect(app.indexOf('if (showingAiPermission)')).toBeLessThan(app.indexOf('if (showingOnboarding)'))
    expect(app).toContain('showingOnboarding: showingFullScreenStep')
    expect(read('mobile/src/screens/SettingsScreen.tsx')).toContain('<AiPermissionSection')
    expect(read('mobile/src/lib/api.ts')).toContain('aiRequestRefusal(path, init.method)')
  })

  it('TC-IOS-028-06: the privacy policy names every company that receives data', () => {
    const policy = read('app/(marketing)/privacy/page.tsx')
    for (const name of [...AI_DATA_RECIPIENTS.map((company) => company.name), 'Zoom', 'Resend', 'Vercel']) {
      expect(policy).toContain(`<li><strong>${name}</strong>`)
    }
  })
})
