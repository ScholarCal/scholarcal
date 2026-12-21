import type { Background } from './schema'

const CUSTOM_IMAGE = /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/
const MAX_CUSTOM_LENGTH = 2_800_000

/**
 * The CSS `background-image` value for an account background, or `null` for none.
 *
 * Pure and shared by every surface that paints it, so a custom image is
 * validated the same way everywhere before it reaches a `url(...)`.
 */
export function backgroundImageCss(background: Background, assetOrigin = ''): string | null {
  if (background.type === 'custom') {
    return CUSTOM_IMAGE.test(background.data) && background.data.length <= MAX_CUSTOM_LENGTH
      ? `url("${background.data}")`
      : null
  }
  switch (background.preset) {
    case 'aurora':
      return 'linear-gradient(145deg, #124354, #222044 55%, #491c53)'
    case 'forest':
    case 'lake':
      return `url("${assetOrigin}/images/backgrounds/${background.preset}.webp")`
    default:
      return null
  }
}

/**
 * What the website, desktop, and mobile apps should paint. The extension always
 * shows the account background; these apps honour the account's
 * "use this background in the apps" switch.
 */
export function appBackgroundCss(background: Background, showInApps: boolean, assetOrigin = ''): string | null {
  return showInApps ? backgroundImageCss(background, assetOrigin) : null
}
