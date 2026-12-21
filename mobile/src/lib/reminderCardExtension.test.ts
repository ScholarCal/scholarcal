import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * NTF-016 (IOS-016): the long-press reminder card is the ReminderNotification
 * content extension. Through build 21 its binary did not link
 * UserNotificationsUI, so ExtensionFoundation could not load the extension's
 * context class, the extension trapped on launch (EXC_BREAKPOINT in
 * +[EXConcreteExtensionContextVendor _extensionContextClass]) and iOS showed
 * the plain notification instead of the countdown card.
 */
const ROOT = path.resolve(__dirname, '../../..')
const pbx = readFileSync(path.join(ROOT, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj'), 'utf8')

describe('reminder card extension (IOS-016)', () => {
  it('TC-IOS-016-1: every ReminderNotification configuration links UserNotificationsUI and UserNotifications', () => {
    const configs = pbx.split('isa = XCBuildConfiguration;').filter((block) => block.includes('INFOPLIST_FILE = ReminderNotification/Info.plist;'))
    expect(configs.length).toBeGreaterThanOrEqual(2)
    for (const block of configs) {
      const flags = block.match(/OTHER_LDFLAGS = \(([^)]*)\);/)?.[1] ?? ''
      expect(flags).toMatch(/"-framework",\s*UserNotificationsUI,/)
      expect(flags).toMatch(/"-framework",\s*UserNotifications,/)
    }
  })

  it('TC-IOS-016-2: the extension answers the category the server sends and the app registers', () => {
    const plist = readFileSync(path.join(ROOT, 'ios', 'App', 'ReminderNotification', 'Info.plist'), 'utf8')
    const delegate = readFileSync(path.join(ROOT, 'ios', 'App', 'App', 'AppDelegate.swift'), 'utf8')
    const server = readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'pushPresentation.ts'), 'utf8')
    for (const source of [plist, delegate, server]) expect(source).toContain('SCHOLARCAL_EVENT_REMINDER')
  })
})
