import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const manifestPath = join(process.cwd(), 'ios/App/App/PrivacyInfo.xcprivacy')
const projectPath = join(process.cwd(), 'ios/App/App.xcodeproj/project.pbxproj')

describe('iOS privacy manifest', () => {
  it('TC-IPM-01: declares app data collection without tracking', () => {
    const manifest = readFileSync(manifestPath, 'utf8')

    expect(manifest).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/)
    for (const dataType of [
      'Name',
      'EmailAddress',
      'PhoneNumber',
      'UserID',
      'DeviceID',
      'PurchaseHistory',
      'OtherUserContent',
      'AudioData',
      'ProductInteraction',
      'Contacts',
      'EmailsOrTextMessages',
      'PhotosorVideos',
      'CustomerSupport',
      'OtherUsageData',
    ]) {
      expect(manifest).toContain(`<string>NSPrivacyCollectedDataType${dataType}</string>`)
    }
  })

  it('TC-IPM-02: bundles the privacy manifest in the application target', () => {
    const project = readFileSync(projectPath, 'utf8')

    expect(project).toContain('PrivacyInfo.xcprivacy in Resources')
  })
})
