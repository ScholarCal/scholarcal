import { describe, expect, it } from 'vitest'
import {
  buildAndroidAssetLinks,
  buildAppleAppSiteAssociation,
  parseAndroidReleaseFingerprints,
} from './siteAssociations'

describe('native site association documents', () => {
  it('publishes the ScholarCal Apple team and bundle ID', () => {
    expect(buildAppleAppSiteAssociation().applinks.details[0].appID)
      .toBe('KC39RL5C7W.com.scholarcal.app')
  })

  it('TC-SA-01: opens only routes the installed app can resolve', () => {
    const paths = buildAppleAppSiteAssociation().applinks.details[0].paths
    expect(paths).toContain('/events/*')
    expect(paths).toContain('/tasks/*')
    expect(paths).toContain('/notes')
    expect(paths).toContain('/contacts/*')
    expect(paths).toContain('/invitations/*')
    expect(paths).toContain('/agent/messages/*')
    expect(paths).not.toContain('*')
    expect(paths).not.toContain('/privacy')
    expect(paths).not.toContain('/terms')
    expect(paths).not.toContain('/contact')
    expect(paths).not.toContain('/i/*')
    expect(paths).not.toContain('/join/*')
  })

  it('accepts only complete SHA-256 certificate fingerprints', () => {
    const valid = Array.from({ length: 32 }, () => 'ab').join(':')
    expect(parseAndroidReleaseFingerprints(`${valid},invalid,${valid}`)).toEqual([valid.toUpperCase()])
    expect(buildAndroidAssetLinks([valid.toUpperCase()])[0].target.package_name).toBe('com.scholarcal.app')
  })
})
