'use client'

// The opaque offer token is read from the query string and must never be
// pre-rendered or cached as a static page.
export const dynamic = 'force-dynamic'

import { useSearchParams } from 'next/navigation'
import { Gift, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { createClient } from '@/lib/supabase/client'
import { Suspense, useState } from 'react'

function OfferContent() {
  const searchParams = useSearchParams()
  const token = searchParams.get('token')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const accept = async () => {
    if (!token) { setError('This offer link is incomplete.'); return }
    setLoading(true); setError(null)
    const origin = window.location.origin
    const returnPath = `/offer/early-supporter?token=${encodeURIComponent(token)}`
    const supabase = createClient()
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) { window.location.href = `/auth/signin?next=${encodeURIComponent(returnPath)}`; return }
    try {
      const response = await fetch('/api/billing/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan_key: 'pro_monthly', source: 'campaign', offer_token: token,
          success_url: `${origin}/dashboard?billing=early-supporter`,
          cancel_url: `${origin}${returnPath}`,
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !body.url) throw new Error(body.error ?? 'Could not start your offer.')
      window.location.href = body.url
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not start your offer.')
      setLoading(false)
    }
  }

  return <section className="container flex min-h-[70vh] items-center justify-center py-14">
    <Card className="w-full max-w-xl border-primary/40 shadow-xl">
      <CardHeader className="items-center text-center">
        <div className="mb-3 rounded-full bg-primary/10 p-4 text-primary"><Gift className="h-10 w-10" /></div>
        <CardTitle className="text-3xl">Two months of Plus, on us</CardTitle>
        <CardDescription className="text-base">A thank-you for being part of the future.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-center">
        <p>Use all of ScholarCal Plus free for two calendar months. Afterward, your subscription renews at <strong>$3.99 USD/month</strong>, plus applicable tax, unless you cancel.</p>
        <p className="text-sm text-muted-foreground">A payment method is required. Stripe hosts checkout securely; cancel anytime in Billing before the trial ends to avoid the first charge.</p>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <Button className="w-full" size="lg" disabled={loading} onClick={() => void accept()}>{loading ? 'Opening secure checkout…' : 'Accept offer'}</Button>
        <p className="flex items-center justify-center gap-1 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" /> Your offer is tied to the ScholarCal account that received it.</p>
      </CardContent>
    </Card>
  </section>
}

export default function EarlySupporterOfferPage() {
  return <Suspense fallback={<section className="container py-14" />}><OfferContent /></Suspense>
}
