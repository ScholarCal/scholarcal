import { describe, expect, it } from 'vitest'
import { derivePushSettingState, toPushPermission } from './pushSettingState'

describe('derivePushSettingState (Settings push row)', () => {
  it('TC-NTF010-12: granted permission + notify_push=true is On', () => {
    expect(derivePushSettingState({ permission: 'granted', notifyPush: true })).toBe('on')
  })

  it('TC-NTF010-13: granted permission but notify_push=false still offers Enable', () => {
    expect(derivePushSettingState({ permission: 'granted', notifyPush: false })).toBe('off')
  })

  it('TC-NTF010-14: denied permission is denied regardless of notify_push (iOS cannot re-prompt)', () => {
    expect(derivePushSettingState({ permission: 'denied', notifyPush: true })).toBe('denied')
    expect(derivePushSettingState({ permission: 'denied', notifyPush: false })).toBe('denied')
    expect(derivePushSettingState({ permission: 'denied', notifyPush: null })).toBe('denied')
  })

  it('TC-NTF010-15: not yet asked, or off-device, offers Enable', () => {
    expect(derivePushSettingState({ permission: 'prompt', notifyPush: true })).toBe('off')
    expect(derivePushSettingState({ permission: 'prompt-with-rationale', notifyPush: false })).toBe('off')
    expect(derivePushSettingState({ permission: 'unavailable', notifyPush: true })).toBe('off')
  })

  it('TC-NTF010-16: unknown permission, or granted with settings not loaded, is checking', () => {
    expect(derivePushSettingState({ permission: null, notifyPush: true })).toBe('checking')
    expect(derivePushSettingState({ permission: 'granted', notifyPush: null })).toBe('checking')
  })

  it('TC-NTF010-17: a successful enable (granted + notify_push=true) flips straight to On', () => {
    const before = derivePushSettingState({ permission: 'prompt', notifyPush: false })
    const after = derivePushSettingState({ permission: 'granted', notifyPush: true })
    expect([before, after]).toEqual(['off', 'on'])
  })

  it('normalises unexpected plugin values to prompt', () => {
    expect(toPushPermission('granted')).toBe('granted')
    expect(toPushPermission('denied')).toBe('denied')
    expect(toPushPermission(undefined)).toBe('prompt')
    expect(toPushPermission('weird')).toBe('prompt')
  })
})
