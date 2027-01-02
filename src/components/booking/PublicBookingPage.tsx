'use client'

import { useFormTrap } from '@/components/FormTrap'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'

type Slot = { start: string; end: string }
type Branding = { logoUrl: string | null; backgroundUrl: string | null; backgroundColor: string | null }

// Branding asset URLs come from our own API; anything else is ignored.
const safeAssetUrl = (value: string | null | undefined) => typeof value === 'string' && value.startsWith('/api/book/') ? value : null
const safeColor = (value: string | null | undefined) => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : null

export function brandingStyle(branding: Branding | null): CSSProperties | undefined {
  if (!branding) return undefined
  const color = safeColor(branding.backgroundColor)
  const image = safeAssetUrl(branding.backgroundUrl)
  if (!color && !image) return undefined
  return {
    ...(color ? { backgroundColor: color } : {}),
    ...(image ? { backgroundImage: `url("${image}")`, backgroundSize: 'cover', backgroundPosition: 'center', backgroundAttachment: 'fixed' } : {}),
  }
}

export function PublicBookingPage({ slug }: { slug: string }) {
  const trap = useFormTrap()
  const [slots, setSlots] = useState<Slot[]>([]); const [duration, setDuration] = useState(30); const [selected, setSelected] = useState<Slot | null>(null)
  const [branding, setBranding] = useState<Branding | null>(null); const [loading, setLoading] = useState(true)
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [note, setNote] = useState(''); const [website, setWebsite] = useState('')
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const [booked, setBooked] = useState<{ start: string; end: string; ics: string | null } | null>(null)
  const load = () => fetch(`/api/book/${encodeURIComponent(slug)}/availability`).then(async r => { const body = await r.json(); if (!r.ok) throw new Error(body.error); setSlots(body.slots ?? []); setDuration(body.durationMinutes ?? 30); setBranding(body.branding ?? null) }).catch(e => setError(e.message || 'This booking link is unavailable.')).finally(() => setLoading(false))
  useEffect(() => { void load() }, [slug]) // eslint-disable-line react-hooks/exhaustive-deps
  const byDay = useMemo(() => slots.reduce<Record<string, Slot[]>>((all, slot) => { const key = new Date(slot.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); (all[key] ??= []).push(slot); return all }, {}), [slots])
  const icsHref = useMemo(() => booked?.ics ? `data:text/calendar;charset=utf-8,${encodeURIComponent(booked.ics)}` : null, [booked])
  async function book() {
    if (!selected || !name.trim() || !email.trim()) return
    setSaving(true); setError('')
    try {
      const response = await fetch(`/api/book/${encodeURIComponent(slug)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...trap.headers() }, body: JSON.stringify({ ...selected, name, email, note: note.trim() || undefined, website, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }) })
      const body = await response.json()
      if (!response.ok) { if (response.status === 409) { setSelected(null); void load() } throw new Error(body.error || 'Could not book that time.') }
      setBooked({ start: body.booking?.start ?? selected.start, end: body.booking?.end ?? selected.end, ics: typeof body.ics === 'string' ? body.ics : null })
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not book that time.') } finally { setSaving(false) }
  }
  const pageStyle = brandingStyle(branding)
  const logoUrl = safeAssetUrl(branding?.logoUrl)
  const header = logoUrl ? <img src={logoUrl} alt="" className="mb-4 h-12 w-auto max-w-[200px] object-contain sm:h-14" /> : <p className="text-sm font-medium text-primary">ScholarCal</p>
  if (booked) return <main className="min-h-screen bg-background px-4 py-12 sm:py-20" style={pageStyle}><section className="mx-auto max-w-lg rounded-2xl border bg-card p-6 text-center shadow-sm sm:p-8">{logoUrl && <img src={logoUrl} alt="" className="mx-auto mb-4 h-12 w-auto max-w-[200px] object-contain" />}<h1 className="text-2xl font-semibold">You’re booked.</h1><p className="mt-3 text-muted-foreground">{new Date(booked.start).toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })} – {new Date(booked.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p><p className="mt-2 text-sm text-muted-foreground">Save the meeting to your own calendar.</p>{icsHref && <a href={icsHref} download="booking.ics" className="mt-5 inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">Add to calendar (.ics)</a>}</section></main>
  return <main className="min-h-screen bg-background px-3 py-6 sm:px-4 sm:py-20" style={pageStyle}><section className="mx-auto max-w-5xl rounded-2xl border bg-card p-4 shadow-sm sm:p-8"><div className="grid gap-8 md:grid-cols-[1.15fr_.9fr] md:gap-10"><div>{header}<h1 className="mt-2 text-2xl font-semibold">Pick a time</h1><p className="mt-2 text-sm text-muted-foreground">{duration}-minute meeting, shown in your local time. No account needed.</p>{error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}<div className="mt-6 space-y-5">{Object.entries(byDay).map(([day, daySlots]) => <section key={day}><h2 className="mb-2 text-sm font-medium">{day}</h2><div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">{daySlots.map(slot => <button type="button" key={slot.start} onClick={() => setSelected(slot)} aria-pressed={selected?.start === slot.start} className={`min-h-[44px] rounded-md border px-3 py-2 text-sm ${selected?.start === slot.start ? 'border-primary bg-primary text-primary-foreground' : 'hover:border-primary'}`}>{new Date(slot.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</button>)}</div></section>)}{loading && <p className="text-sm text-muted-foreground">Loading available times…</p>}{!loading && !error && slots.length === 0 && <p className="text-sm text-muted-foreground">No times are available right now.</p>}</div></div><form className="space-y-4" onSubmit={e => { e.preventDefault(); void book() }}>{trap.field}<h2 className="text-lg font-semibold">Your details</h2><label className="grid gap-1 text-sm">Name<input className="h-11 rounded-md border bg-background px-3 text-base sm:text-sm" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" autoComplete="name" maxLength={120} required /></label><label className="grid gap-1 text-sm">Email<input className="h-11 rounded-md border bg-background px-3 text-base sm:text-sm" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" type="email" autoComplete="email" maxLength={200} required /></label><label className="grid gap-1 text-sm">Note <span className="text-muted-foreground">(optional)</span><textarea className="min-h-[88px] rounded-md border bg-background px-3 py-2 text-base sm:text-sm" value={note} onChange={e => setNote(e.target.value)} placeholder="Anything to share before the meeting?" maxLength={1000} /></label><div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}><label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={e => setWebsite(e.target.value)} name="website" /></label></div><button type="submit" disabled={!selected || !name.trim() || !email.trim() || saving} className="h-11 w-full rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">{saving ? 'Confirming…' : selected ? `Book ${new Date(selected.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'Choose a time'}</button></form></div></section></main>
}
