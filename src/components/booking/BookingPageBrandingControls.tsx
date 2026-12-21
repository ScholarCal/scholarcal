'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  brandingFileError,
  brandingThumbnailUrl,
  BRANDING_UPLOAD_TYPES,
  COLOR_SAVE_DELAY_MS,
  normalizeBrandingColor,
  type BrandingField,
} from '@/lib/bookingLinks/brandingClient'

type Branding = { hasLogo: boolean; hasBackground: boolean; backgroundColor: string | null; updatedAt?: string | null }
type State = { canCustomize: boolean; planLabel: string; branding: Branding }

const ACCEPT = BRANDING_UPLOAD_TYPES.join(',')

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Could not read that file.')); reader.readAsDataURL(file) })
}

/**
 * Settings → Booking page: logo, background image and colour for the public
 * booking page (BKL-006, BKL-007). A compact card — a thumbnail with Change /
 * Remove per image and a swatch that saves when it changes. Gated server-side;
 * lower tiers see an upgrade hint.
 */
export function BookingPageBrandingControls() {
  const [state, setState] = useState<State | null>(null)
  const [color, setColor] = useState('#1f2937')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const colorTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    fetch('/api/booking-links/branding').then(async r => {
      if (!r.ok) return
      const body = await r.json()
      setState({ canCustomize: body.canCustomize === true, planLabel: body.planLabel || 'Plus', branding: body.branding })
      if (body.branding?.backgroundColor) setColor(body.branding.backgroundColor)
    }).catch(() => undefined)
    return () => { if (colorTimer.current) clearTimeout(colorTimer.current) }
  }, [])

  async function save(body: Record<string, string | null>, done: string) {
    setBusy(true); setMessage('')
    try {
      const response = await fetch('/api/booking-links/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save.')
      setState(current => current ? { ...current, branding: result.branding } : current)
      setMessage(done)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  async function upload(field: BrandingField, file: File | undefined) {
    if (!file) return
    const problem = brandingFileError(field, file)
    if (problem) { setMessage(problem); return }
    await save({ [field]: await readAsDataUrl(file) }, field === 'logo' ? 'Logo saved.' : 'Background saved.')
  }

  // The swatch saves itself: native colour pickers fire on every drag step, so
  // the last value is saved once the picker rests.
  function changeColor(value: string) {
    setColor(value)
    const next = normalizeBrandingColor(value)
    if (!next) return
    if (colorTimer.current) clearTimeout(colorTimer.current)
    colorTimer.current = setTimeout(() => {
      colorTimer.current = null
      if (next !== state?.branding.backgroundColor) void save({ background_color: next }, 'Colour saved.')
    }, COLOR_SAVE_DELAY_MS)
  }

  if (!state) return null

  if (!state.canCustomize) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Booking page</CardTitle>
          <CardDescription>
            Add your logo and a background image or colour to your booking page on the {state.planLabel} plan.{' '}
            <a className="text-primary underline" href="/pricing">See plans</a>
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  const b = state.branding
  const row = (
    label: string,
    field: BrandingField,
    has: boolean,
    thumb: ReactNode,
    removeBody: Record<string, null>,
    removed: string,
  ) => (
    <div className="flex items-center gap-3">
      <span className="w-24 shrink-0 text-sm text-muted-foreground">{label}</span>
      {thumb}
      <label className={`cursor-pointer text-sm text-primary hover:underline ${busy ? 'pointer-events-none opacity-50' : ''}`}>
        {has ? 'Change' : 'Upload'}
        <input type="file" accept={ACCEPT} className="sr-only" disabled={busy} onChange={e => { void upload(field, e.target.files?.[0]); e.target.value = '' }} />
      </label>
      {has && (
        <Button size="sm" variant="ghost" className="h-7 px-2 text-sm" disabled={busy} onClick={() => void save(removeBody, removed)}>Remove</Button>
      )}
    </div>
  )

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Booking page</CardTitle>
        <CardDescription>How your public booking page looks to guests.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {row('Logo', 'logo', b.hasLogo,
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted">
            {b.hasLogo && <img src={brandingThumbnailUrl('logo', b.updatedAt)} alt="Booking page logo" className="h-full w-full object-contain" />}
          </div>,
          { logo: null }, 'Logo removed.')}
        {row('Background', 'background_image', b.hasBackground,
          <div className="h-10 w-16 shrink-0 overflow-hidden rounded border bg-muted" style={b.backgroundColor ? { backgroundColor: b.backgroundColor } : undefined}>
            {b.hasBackground && <img src={brandingThumbnailUrl('background', b.updatedAt)} alt="Booking page background" className="h-full w-full object-cover" />}
          </div>,
          { background_image: null }, 'Background image removed.')}
        <div className="flex items-center gap-3">
          <label htmlFor="booking-page-colour" className="w-24 shrink-0 text-sm text-muted-foreground">Colour</label>
          <input id="booking-page-colour" type="color" value={color} disabled={busy} onChange={e => changeColor(e.target.value)} className="h-8 w-10 cursor-pointer rounded border bg-transparent p-0.5" aria-label="Background colour" />
          {b.backgroundColor && (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-sm" disabled={busy} onClick={() => {
              // Cancel a pending swatch save, or it would re-save the colour just removed.
              if (colorTimer.current) clearTimeout(colorTimer.current)
              colorTimer.current = null
              void save({ background_color: null }, 'Colour removed.')
            }}>Remove</Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          PNG, JPEG or WebP. Logo up to 1 MB, background up to 3 MB.{message && <span className="ml-1 text-foreground">{message}</span>}
        </p>
      </CardContent>
    </Card>
  )
}
