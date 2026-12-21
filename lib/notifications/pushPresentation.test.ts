import { describe, expect, it } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { importPKCS8 } from 'jose'
import { applePushPayload, normalizePushPrivateKey, pushPresentation } from '../../supabase/functions/_shared/pushPresentation'
describe('push presentation and signing configuration', () => {
  it('normalizes genuine PKCS8 keys in dashboard, JSON and base64 forms', async () => {
    const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
    const pem=privateKey.export({type:'pkcs8',format:'pem'}).toString()
    for(const value of [pem,JSON.stringify(pem),pem.replace(/\n/g,'\\n'),`'${pem}'`,btoa(pem)]) {
      await expect(importPKCS8(normalizePushPrivateKey(value),'ES256')).resolves.toBeTruthy()
    }
  })
  it('routes only timed reminders into the expanded countdown presentation', () => {
    const alert = { title: 'Reminder: Lunch', body: 'Lunch starts in 10 minutes.' }
    const timed = { kind: 'event_reminder', start_time: '2026-11-19T12:30:00Z' }
    const { aps } = applePushPayload({ ...alert, data: timed })
    expect(aps.category).toBe('SCHOLARCAL_EVENT_REMINDER')
    // The alert keeps the reminder's own wording ("starts in N minutes"), with the theme emoji in front of the title.
    const themed = { title: '🍽️ Reminder: Lunch', body: 'Lunch starts in 10 minutes.' }
    expect(aps.alert).toEqual(themed)
    expect(applePushPayload({ ...alert, data: { ...timed, title: 'Lunch', timezone: 'America/New_York' } }).aps.alert).toEqual(themed)
    for (const data of [{ ...timed, all_day: true }, { ...timed, local_time: '08:00' },
      { ...timed, start_time: 'invalid' }, { ...timed, kind: 'invitation' }]) {
      const fallback = applePushPayload({ ...alert, data })
      expect(fallback.aps.category).toBeUndefined()
      expect(fallback.aps.alert).toEqual(data.kind === 'event_reminder' ? themed : alert)
    }
  })

  it('rejects malformed keys without reflecting secret material', () => {
    expect(()=>normalizePushPrivateKey('sensitive-bad-key')).toThrow('Push signing key is malformed')
  })
  it('only marks imminent event reminders as time sensitive and bounds retention', () => {
    const now=Date.parse('2026-09-22T12:00:00Z')
    expect(pushPresentation({kind:'event_reminder',start_time:'2026-09-22T12:30:00Z',expires_at:'2026-09-22T12:30:00Z'},now)).toMatchObject({interruptionLevel:'time-sensitive',ttl:1800})
    expect(pushPresentation({kind:'event_reminder',start_time:'2026-09-23T12:30:00Z'},now).interruptionLevel).toBe('active')
    expect(pushPresentation({kind:'a2a_meeting_proposal',start_time:'2026-09-22T12:30:00Z'},now).interruptionLevel).toBe('active')
    // NTF-018: a requested test breaks through a Focus instead of being filed silently.
    expect(pushPresentation({kind:'test_notification'},now).interruptionLevel).toBe('time-sensitive')
    expect(pushPresentation({expires_at:'2026-09-22T11:59:00Z'},now).ttl).toBe(0)
  })
})
