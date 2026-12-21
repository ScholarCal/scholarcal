/**
 * Browser-side helpers for the Settings → Booking page card (BKL-007). Kept
 * free of `sharp` (lib/bookingLinks/branding.ts) so the client bundle can use
 * them; the server re-validates everything (BKL-006).
 */

export type BrandingField = 'logo' | 'background_image'

export const BRANDING_UPLOAD_LIMITS: Record<BrandingField, number> = { logo: 1_000_000, background_image: 3_000_000 }
export const BRANDING_UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

/** Why a picked file cannot be uploaded, or null when it can. */
export function brandingFileError(field: BrandingField, file: { type: string; size: number }): string | null {
  if (!(BRANDING_UPLOAD_TYPES as readonly string[]).includes(file.type)) return 'Use a PNG, JPEG or WebP image.'
  if (file.size > BRANDING_UPLOAD_LIMITS[field]) {
    return field === 'logo' ? 'Logos must be 1 MB or smaller.' : 'Background images must be 3 MB or smaller.'
  }
  return null
}

/** The owner's own stored image, cache-busted by the branding row's updated_at. */
export function brandingThumbnailUrl(asset: 'logo' | 'background', updatedAt: string | null | undefined): string {
  return `/api/booking-links/branding/${asset}?v=${encodeURIComponent(String(updatedAt ?? ''))}`
}

/** A colour the PUT route accepts (#rrggbb), lower-cased; null for anything else. */
export function normalizeBrandingColor(value: string | null | undefined): string | null {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : null
}

/** How long the colour picker must rest before its value is saved. */
export const COLOR_SAVE_DELAY_MS = 400
