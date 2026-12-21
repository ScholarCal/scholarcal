import sharp from 'sharp'
import { z } from 'zod'
import { canCustomizeBookingPage } from '@/lib/billing/bookingPageBranding'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'

export type BrandingAsset = 'logo' | 'background'

/** Upload limits on the decoded source image (BKL-006). */
export const BRANDING_SOURCE_LIMITS: Record<BrandingAsset, number> = {
  logo: 1_000_000,
  background: 3_000_000,
}
/** Whole request cap: one 3 MB background as base64 plus JSON overhead, under Vercel's 4.5 MB body limit. */
export const BRANDING_MAX_BODY_CHARS = 4_200_000

const OUTPUT: Record<BrandingAsset, { box: number; quality: number; maxChars: number }> = {
  logo: { box: 512, quality: 85, maxChars: 400_000 },
  background: { box: 1920, quality: 78, maxChars: 2_800_000 },
}

const SOURCE_DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/
const STORED_DATA_URL = /^data:image\/webp;base64,([A-Za-z0-9+/]+={0,2})$/
const ALLOWED_FORMATS = new Set(['png', 'jpeg', 'webp'])

export const brandingUpdateSchema = z.object({
  logo: z.string().max(BRANDING_MAX_BODY_CHARS).nullable().optional(),
  background_image: z.string().max(BRANDING_MAX_BODY_CHARS).nullable().optional(),
  background_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
}).strict()
export type BrandingUpdate = z.infer<typeof brandingUpdateSchema>

export class BrandingImageError extends Error {
  constructor(message: string, readonly status: 400 | 413 = 400) { super(message) }
}

/**
 * Validate type and size, then decode, resize and re-encode as WebP.
 * Only PNG, JPEG and WebP sources are accepted (no SVG: it can carry script);
 * the declared type must match the decoded bytes, and metadata is dropped.
 */
export async function processBrandingImage(dataUrl: string, asset: BrandingAsset): Promise<string> {
  const match = SOURCE_DATA_URL.exec(dataUrl)
  if (!match) throw new BrandingImageError('Use a PNG, JPEG or WebP image.')
  const input = Buffer.from(match[2], 'base64')
  if (input.length === 0) throw new BrandingImageError('Use a PNG, JPEG or WebP image.')
  if (input.length > BRANDING_SOURCE_LIMITS[asset]) {
    throw new BrandingImageError(asset === 'logo' ? 'Logos must be 1 MB or smaller.' : 'Background images must be 3 MB or smaller.', 413)
  }
  let format: string | undefined
  try { format = (await sharp(input, { limitInputPixels: 25_000_000 }).metadata()).format } catch { format = undefined }
  if (!format || !ALLOWED_FORMATS.has(format) || format !== match[1]) throw new BrandingImageError('Use a PNG, JPEG or WebP image.')
  const { box, quality, maxChars } = OUTPUT[asset]
  let output: Buffer
  try {
    output = await sharp(input, { limitInputPixels: 25_000_000 }).rotate()
      .resize(box, box, { fit: 'inside', withoutEnlargement: true }).webp({ quality }).toBuffer()
  } catch {
    throw new BrandingImageError('This image could not be processed. Choose another image.')
  }
  const stored = `data:image/webp;base64,${output.toString('base64')}`
  if (stored.length > maxChars) throw new BrandingImageError('This image is too large after processing. Choose a smaller image.', 413)
  return stored
}

export function decodeStoredImage(dataUrl: unknown): Buffer | null {
  if (typeof dataUrl !== 'string') return null
  const match = STORED_DATA_URL.exec(dataUrl)
  return match ? Buffer.from(match[1], 'base64') : null
}

export type PublicBranding = {
  logoUrl: string | null
  backgroundUrl: string | null
  backgroundColor: string | null
}

/** Whether the owner's current tier allows branding. Fails closed. */
export async function ownerCanCustomizeBookingPage(ownerUserId: string): Promise<boolean> {
  try {
    return canCustomizeBookingPage(await resolveFreshBillingTier(ownerUserId))
  } catch {
    return false
  }
}

/**
 * Branding for a guest, read with the service role and an explicit owner
 * filter. Selects only flags and the colour (never image bytes) and returns
 * null unless the owner's tier still allows customization.
 */
export async function loadPublicBranding(db: any, ownerUserId: string, slug: string): Promise<PublicBranding | null> {
  const { data, error } = await db.from('booking_page_branding')
    .select('has_logo,has_background,background_color,updated_at').eq('user_id', ownerUserId).maybeSingle()
  if (error || !data) return null
  if (!data.has_logo && !data.has_background && !data.background_color) return null
  if (!(await ownerCanCustomizeBookingPage(ownerUserId))) return null
  const version = encodeURIComponent(String(data.updated_at ?? ''))
  const base = `/api/book/${encodeURIComponent(slug)}/branding`
  return {
    logoUrl: data.has_logo ? `${base}/logo?v=${version}` : null,
    backgroundUrl: data.has_background ? `${base}/background?v=${version}` : null,
    backgroundColor: typeof data.background_color === 'string' ? data.background_color : null,
  }
}
