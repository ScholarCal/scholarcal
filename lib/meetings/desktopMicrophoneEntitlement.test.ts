import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The desktop app must be entitled to record audio.
 *
 * The 1.0.0 build signed 2026-07-27 enabled the hardened runtime and shipped
 * without `com.apple.security.device.audio-input`. macOS then denied audio input
 * — and the denial does not surface as an error. `getUserMedia` resolves, the
 * track is live, the container reports the correct duration, and every sample is
 * zero. One session recorded 7.919 seconds at 2.0 kbps, the bitrate of digital
 * silence, with a measured peak input level of 0.
 *
 * `NSMicrophoneUsageDescription` was present, so the app appeared in System
 * Settings > Privacy & Security > Microphone and could be switched on. It looked
 * permitted the whole time. Every meeting recorded through the desktop app from
 * 2026-08-03 onward captured nothing.
 *
 * These are source assertions rather than behaviour tests because the failure
 * happens in the signed bundle, where no unit test can reach it. They exist so
 * the entitlement cannot be dropped again without a red build.
 */

const root = process.cwd()
const entitlements = readFileSync(resolve(root, 'electron/build/entitlements.mac.plist'), 'utf8')
const electronPackage = JSON.parse(readFileSync(resolve(root, 'electron/package.json'), 'utf8'))
const electronMain = readFileSync(resolve(root, 'electron/main.js'), 'utf8')

describe('macOS entitlements', () => {
  it('TC-DME-01: declares the audio-input entitlement', () => {
    expect(entitlements).toContain('com.apple.security.device.audio-input')
  })

  it('TC-DME-02: keeps it while the hardened runtime is on', () => {
    // The two are only coupled under the hardened runtime; without it macOS does
    // not consult the entitlement at all. If hardenedRuntime is ever turned off
    // this test is measuring nothing, so it asserts the pairing explicitly.
    expect(electronPackage.build.mac.hardenedRuntime).toBe(true)
    expect(entitlements).toContain('com.apple.security.device.audio-input')
  })

  it('TC-DME-03: explains both device requests to the user', () => {
    // macOS shows these strings in the permission dialog, and refuses to prompt
    // at all when they are missing.
    const info = electronPackage.build.mac.extendInfo ?? {}
    expect(info.NSMicrophoneUsageDescription).toMatch(/\S/)
    expect(info.NSCameraUsageDescription).toMatch(/\S/)
  })
})

describe('Electron permission handling', () => {
  it('TC-DME-04: answers renderer media permission requests', () => {
    // Electron denies them outright when no handler is registered.
    expect(electronMain).toContain('setPermissionRequestHandler')
  })

  it('TC-DME-05: answers the synchronous permission check too', () => {
    // Chromium consults this in paths the request handler never reaches.
    expect(electronMain).toContain('setPermissionCheckHandler')
  })

  it('TC-DME-06: does not hand the microphone to arbitrary origins', () => {
    // The window loads a remote page, so a blanket grant would follow whatever
    // that page navigated to.
    expect(electronMain).toContain('scholarcal.com')
    expect(electronMain).not.toMatch(/setPermissionRequestHandler\([^)]*\)\s*=>\s*callback\(true\)/)
  })
})
