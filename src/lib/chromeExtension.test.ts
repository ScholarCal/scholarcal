import { describe, expect, it } from 'vitest'
import { resolveChromeExtensionStoreUrl } from './chromeExtension'

const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop'

describe('resolveChromeExtensionStoreUrl', () => {
  it('accepts current Chrome Web Store listing URLs and removes tracking data', () => {
    expect(
      resolveChromeExtensionStoreUrl(
        `https://chromewebstore.google.com/detail/scholarcal/${EXTENSION_ID}?utm_source=site#reviews`,
      ),
    ).toBe(`https://chromewebstore.google.com/detail/scholarcal/${EXTENSION_ID}`)

    expect(
      resolveChromeExtensionStoreUrl(`https://chromewebstore.google.com/detail/${EXTENSION_ID}`),
    ).toBe(`https://chromewebstore.google.com/detail/${EXTENSION_ID}`)
  })

  it('supports legacy official listing URLs', () => {
    expect(
      resolveChromeExtensionStoreUrl(
        `https://chrome.google.com/webstore/detail/scholarcal/${EXTENSION_ID}`,
      ),
    ).toBe(`https://chrome.google.com/webstore/detail/scholarcal/${EXTENSION_ID}`)
  })

  it('fails closed for missing, malformed, or non-store URLs', () => {
    expect(resolveChromeExtensionStoreUrl(undefined)).toBeNull()
    expect(resolveChromeExtensionStoreUrl('')).toBeNull()
    expect(resolveChromeExtensionStoreUrl('not a URL')).toBeNull()
    expect(resolveChromeExtensionStoreUrl(`http://chromewebstore.google.com/detail/${EXTENSION_ID}`)).toBeNull()
    expect(resolveChromeExtensionStoreUrl(`https://example.com/detail/${EXTENSION_ID}`)).toBeNull()
    expect(resolveChromeExtensionStoreUrl(`https://chromewebstore.google.com.evil.test/detail/${EXTENSION_ID}`)).toBeNull()
    expect(resolveChromeExtensionStoreUrl(`https://chromewebstore.google.com/detail/fake/nested/${EXTENSION_ID}`)).toBeNull()
    expect(resolveChromeExtensionStoreUrl('https://chromewebstore.google.com/detail/not-an-extension-id')).toBeNull()
  })
})
