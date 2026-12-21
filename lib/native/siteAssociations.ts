const ANDROID_FINGERPRINT = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/

export const SCHOLARCAL_APP_ID = 'com.scholarcal.app'
export const SCHOLARCAL_APPLE_TEAM_ID = 'KC39RL5C7W'
export const SCHOLARCAL_IOS_DEEP_LINK_PATHS = [
  '/event/*',
  '/events/*',
  '/task/*',
  '/tasks/*',
  '/notes',
  '/notes/*',
  '/contact/*',
  '/contacts/*',
  '/invitation/*',
  '/invitations/*',
  '/agent/messages/*',
  // Agent pairing: a QR code encodes https://scholarcal.com/pair/<code>, and
  // this is what makes the iOS Camera app hand it to ScholarCal instead of
  // Safari. Without the app installed the same URL still opens the web page,
  // which offers the App Store — so one code works for both cases.
  '/pair/*',
] as const

export function buildAppleAppSiteAssociation() {
  return {
    applinks: {
      apps: [],
      details: [{
        appID: `${SCHOLARCAL_APPLE_TEAM_ID}.${SCHOLARCAL_APP_ID}`,
        paths: [...SCHOLARCAL_IOS_DEEP_LINK_PATHS],
      }],
    },
    webcredentials: {
      apps: [`${SCHOLARCAL_APPLE_TEAM_ID}.${SCHOLARCAL_APP_ID}`],
    },
  }
}

export function parseAndroidReleaseFingerprints(value: string | undefined): string[] {
  if (!value) return []
  return Array.from(new Set(
    value
      .split(',')
      .map((fingerprint) => fingerprint.trim().toUpperCase())
      .filter((fingerprint) => ANDROID_FINGERPRINT.test(fingerprint)),
  ))
}

export function buildAndroidAssetLinks(fingerprints: string[]) {
  if (fingerprints.length === 0) return []
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: SCHOLARCAL_APP_ID,
      sha256_cert_fingerprints: fingerprints,
    },
  }]
}
