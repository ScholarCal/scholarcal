export type NavigationViewport = 'unknown' | 'mobile' | 'desktop'

export const DESKTOP_NAV_MIN_WIDTH = 1024
export const MOBILE_NAV_MAX_WIDTH = DESKTOP_NAV_MIN_WIDTH - 1
export const MOBILE_NAV_MEDIA_QUERY = `(max-width: ${MOBILE_NAV_MAX_WIDTH}px)`

export function navigationViewportForWidth(width: number): Exclude<NavigationViewport, 'unknown'> {
  return width >= DESKTOP_NAV_MIN_WIDTH ? 'desktop' : 'mobile'
}
