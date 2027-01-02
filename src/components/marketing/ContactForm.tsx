'use client'

import { useFormTrap } from '@/components/FormTrap'
import { useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

/**
 * Sends an enquiry to /api/contact, which stores it and then notifies
 * best-effort. The fallback address is shown on failure so a visitor is never
 * left with no way to reach us.
 */
export function ContactForm({
  source = 'contact',
  heading,
  description,
  fallbackEmail = 'hello@scholarcal.com',
}: {
  source?: 'contact' | 'enterprise' | 'careers'
  heading?: string
  description?: string
  fallbackEmail?: string
}) {
  const trap = useFormTrap()
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSubmitting(true)
    setError(null)

    const form = e.currentTarget
    const value = (name: string) =>
      (form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? ''

    const res = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...trap.headers() },
      body: JSON.stringify({
        name: value('name'),
        email: value('email'),
        phone: value('phone'),
        message: value('message'),
        source,
      }),
    }).catch(() => null)

    setSubmitting(false)

    if (!res || !res.ok) {
      const detail = res ? ((await res.json().catch(() => null))?.error as string) : null
      setError(detail || 'Something went wrong. Please try again.')
      return
    }
    setDone(true)
  }

  if (done) {
    return (
      <div className="rounded-xl border bg-card/40 p-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#34D399]/15">
          <Check className="h-6 w-6 text-[#34D399]" />
        </div>
        <h3 className="mt-5 text-xl font-semibold">Message sent</h3>
        <p className="mx-auto mt-3 max-w-md text-muted-foreground">
          Thanks — we&apos;ll get back to you at the email you gave us, usually within a
          business day.
        </p>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {trap.field}
      {heading && <h3 className="text-lg font-semibold">{heading}</h3>}
      {description && <p className="text-sm text-muted-foreground">{description}</p>}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="cf-name">Name</Label>
          <Input id="cf-name" name="name" required maxLength={120} placeholder="Your name" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="cf-email">Email</Label>
          <Input
            id="cf-email"
            name="email"
            type="email"
            required
            maxLength={200}
            placeholder="you@example.com"
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="cf-phone">
          Phone <span className="text-muted-foreground">(optional)</span>
        </Label>
        <Input id="cf-phone" name="phone" type="tel" maxLength={40} placeholder="+1 555 123 4567" />
      </div>

      <div className="space-y-2">
        <Label htmlFor="cf-message">Message</Label>
        <Textarea
          id="cf-message"
          name="message"
          required
          rows={5}
          maxLength={5000}
          placeholder="What can we help with?"
        />
      </div>

      {error && (
        <p className="text-sm text-destructive">
          {error}{' '}
          <a href={`mailto:${fallbackEmail}`} className="underline underline-offset-4">
            Email us instead
          </a>
          .
        </p>
      )}

      <Button type="submit" size="lg" className="w-full" disabled={submitting}>
        {submitting ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Sending…
          </>
        ) : (
          'Send message'
        )}
      </Button>
    </form>
  )
}
