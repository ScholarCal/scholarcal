const CHROME_EXTENSION_ID_PATTERN = /^[a-p]{32}$/

const STORE_PATH_PREFIXES: Record<string, readonly string[]> = {
  'chromewebstore.google.com': ['detail'],
  'chrome.google.com': ['webstore', 'detail'],
}

/**
 * Accept only canonical Chrome Web Store listing URLs. Keeping this validation
 * separate from the UI makes a missing or mistyped deployment value fail
 * closed instead of rendering an arbitrary public link.
 */
export function resolveChromeExtensionStoreUrl(value: string | undefined | null): string | null {
  const candidate = value?.trim()
  if (!candidate) return null

  try {
    const url = new URL(candidate)
    const expectedPrefix = STORE_PATH_PREFIXES[url.hostname]

    if (
      url.protocol !== 'https:'
      || !expectedPrefix
      || url.username
      || url.password
      || url.port
    ) {
      return null
    }

    const pathParts = url.pathname.split('/').filter(Boolean)
    const hasExpectedPrefix = expectedPrefix.every((part, index) => pathParts[index] === part)
    const listingPathLength = pathParts.length - expectedPrefix.length
    const extensionId = pathParts.at(-1)

    if (
      !hasExpectedPrefix
      || listingPathLength < 1
      || listingPathLength > 2
      || !extensionId
      || !CHROME_EXTENSION_ID_PATTERN.test(extensionId)
    ) {
      return null
    }

    return `${url.origin}/${pathParts.join('/')}`
  } catch {
    return null
  }
}

/** The live ScholarCal listing (SEO-004). Used when no deployment override is set. */
export const CHROME_WEB_STORE_LISTING_URL =
  'https://chromewebstore.google.com/detail/scholarcal/dlnojjgoogbklmehifhnhomgidbindjj'

/** A valid deployment override wins; otherwise link the live listing, never a "coming soon" state. */
export function chromeExtensionListingUrl(value: string | undefined | null): string {
  return resolveChromeExtensionStoreUrl(value) ?? CHROME_WEB_STORE_LISTING_URL
}
