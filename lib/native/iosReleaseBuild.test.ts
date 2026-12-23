import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * TestFlight upload gates for the Xcode project (IOS-019).
 *
 * Builds 21-25 were archived with `CURRENT_PROJECT_VERSION=<n>` on the
 * xcodebuild command line while the project itself still said 13 for the app
 * and 4 for the extensions. The next archive made from the project as written
 * would have reused an old number (App Store Connect rejects a build number
 * that is not higher than the last upload) and shipped extensions whose
 * CFBundleVersion differs from the app's (ITMS-90473 warning).
 */

const ROOT = process.cwd()
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8')
const project = () => read('ios', 'App', 'App.xcodeproj', 'project.pbxproj')

// Highest build number uploaded to App Store Connect for version 1.0
// (~/scholarcal/.archives/ScholarCal-27.xcarchive, from 4de4f931, uploaded 2026-12-22).
// Raise this after every accepted upload.
const HIGHEST_UPLOADED_BUILD = 27

describe('iOS release build numbers and privacy manifests (IOS-019)', () => {
  it('TC-IOS-019-01: the app and both extensions share one build number and one version in every configuration', () => {
    const pbx = project()
    const builds = [...pbx.matchAll(/CURRENT_PROJECT_VERSION = ([^;]+);/g)].map((m) => m[1].trim())
    const versions = [...pbx.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((m) => m[1].trim())
    // App, NextEvent and ReminderNotification, Debug and Release each.
    expect(builds).toHaveLength(6)
    expect(versions).toHaveLength(6)
    expect(new Set(builds).size).toBe(1)
    expect(new Set(versions).size).toBe(1)
    expect(builds[0]).toMatch(/^\d+$/)
  })

  it('TC-IOS-019-02: the build number is above the last one uploaded to App Store Connect', () => {
    const build = Number(/CURRENT_PROJECT_VERSION = (\d+);/.exec(project())?.[1])
    expect(build).toBeGreaterThan(HIGHEST_UPLOADED_BUILD)
  })

  it('TC-IOS-019-03: every bundle that reads app-group UserDefaults declares it in its own privacy manifest', () => {
    // ScholarCalIntents.swift (app group UserDefaults) is compiled into the app and the NextEvent extension.
    expect(read('ios', 'App', 'NextEvent', 'ScholarCalIntents.swift')).toContain('UserDefaults(suiteName:')
    for (const manifest of [
      read('ios', 'App', 'App', 'PrivacyInfo.xcprivacy'),
      read('ios', 'App', 'NextEvent', 'PrivacyInfo.xcprivacy'),
    ]) {
      expect(manifest).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/)
      expect(manifest).toMatch(
        /NSPrivacyAccessedAPICategoryUserDefaults<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>\s*<string>1C8F\.1<\/string>/,
      )
    }
    const pbx = project()
    const nextEventTarget = /\/\* "NextEvent" \*\/ = \{[\s\S]*?buildPhases = \(([\s\S]*?)\);/.exec(pbx)?.[1] ?? ''
    const resourcesId = /([0-9A-F]{24}) \/\* Resources \*\//.exec(nextEventTarget)?.[1]
    expect(resourcesId).toBeTruthy()
    const phase = new RegExp(`${resourcesId} /\\* Resources \\*/ = \\{[\\s\\S]*?files = \\(([\\s\\S]*?)\\);`).exec(pbx)?.[1] ?? ''
    expect(phase).toContain('PrivacyInfo.xcprivacy in Resources')
  })
})

describe('Capacitor plugin method lists (IOS-027)', () => {
  it('TC-IOS-027-01: every pluginMethods list states its type, so Swift does not infer optionals and break the build', () => {
    const plugins = [
      ['ios', 'App', 'App', 'NextEventPlugin.swift'],
      ['mobile', 'plugins', 'meeting-recorder', 'ios', 'Sources', 'ScholarCalMeetingRecorderPlugin', 'ScholarCalMeetingRecorderPlugin.swift'],
      ['mobile', 'plugins', 'storekit', 'ios', 'Sources', 'ScholarCalStoreKitPlugin', 'ScholarCalStoreKitPlugin.swift'],
      ['mobile', 'plugins', 'tabbar', 'ios', 'Sources', 'ScholarCalTabBarPlugin', 'ScholarCalTabBarPlugin.swift'],
    ]
    for (const file of plugins) {
      const lists = read(...file).match(/let pluginMethods.*/g) ?? []
      expect(lists.length, file.join('/')).toBeGreaterThan(0)
      for (const list of lists) expect(list, file.join('/')).toContain('let pluginMethods: [CAPPluginMethod] =')
    }
  })
})
