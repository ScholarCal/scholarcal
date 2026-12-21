import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * native.ts and App.tsx import Capacitor plugins that do not load under node,
 * so pin the NTF-010 wiring at the source level; the behavior itself is tested
 * in pushRegistration.test.ts.
 */
const native = readFileSync(path.resolve(__dirname, 'native.ts'), 'utf8')
const app = readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8')

describe('native push re-registration wiring (NTF-010)', () => {
  it('TC-NTF010-09: resume re-registers from the existing appStateChange listener', () => {
    expect(native).toMatch(/App\.addListener\('appStateChange', \(\{ isActive \}\) => \{\s+if \(isActive\) \{[\s\S]{0,300}pushReregistration\.onResume\(\)/)
  })

  it('TC-NTF010-10: launch re-registers once a user is signed in', () => {
    expect(app).toMatch(/if \(!user\) return\s+reregisterPushOnLaunch\(\)\s+\}, \[user\?\.id\]\)/)
  })

  it('TC-NTF010-11: only the explicit flow may prompt; the silent flow checks without prompting', () => {
    const silent = native.slice(native.indexOf('export const pushReregistration'))
    expect(silent).toContain('PushNotifications.checkPermissions()')
    expect(silent).not.toContain('requestPermissions')
    const explicit = native.slice(native.indexOf('export async function registerNativePush'), native.indexOf('export const pushReregistration'))
    expect(explicit).toContain('PushNotifications.requestPermissions()')
    expect(explicit).toContain('await upsertDeviceToken(token)')
  })
})
