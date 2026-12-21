import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import Stripe from 'stripe'
import { CalendarClock, Check } from 'lucide-react'

import { CTASection } from '@/components/marketing/CTASection'
import { Hero } from '@/components/marketing/Hero'
import type { PricingCardProps } from '@/components/marketing/PricingCard'
import { PricingPlans } from '@/components/marketing/PricingPlans'
import { Button } from '@/components/ui/button'
import { ContactForm } from '@/components/marketing/ContactForm'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatUsd, PLAN_CATALOG, PLAN_TIERS, type PlanTier } from '@/lib/billing/planCatalog'
import { planCardContent, planComparisonRows, type PlanFeatureOptions } from '@/lib/billing/planFeatures'
import { isVideoSummariesEnabledOnServer } from '@/lib/videos/featureFlags'

// Rendered per request: the video rows follow FEATURE_VIDEO_SUMMARIES at
// runtime, like the summary APIs, instead of the value read at build time.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  alternates: { canonical: '/pricing' },
  title: 'Pricing — ScholarCal',
  description: `Start free, then upgrade to ScholarCal ${PLAN_CATALOG.pro.name} (${formatUsd(PLAN_CATALOG.pro.monthlyPrice)}/mo) or ${PLAN_CATALOG.max.name} (${formatUsd(PLAN_CATALOG.max.monthlyPrice)}/mo) for more AI scheduling, meetings, transcription and searchable history. Weekly allowances reset every Monday.`,
}

const PLAN_PRICE_ENV_KEYS: Record<string, string | undefined> = {
  pro_monthly: process.env.STRIPE_PRICE_PRO_MONTHLY,
  pro_annual: process.env.STRIPE_PRICE_PRO_ANNUAL,
  max_monthly: process.env.STRIPE_PRICE_MAX_MONTHLY,
  max_annual: process.env.STRIPE_PRICE_MAX_ANNUAL,
}

async function getLiveDisplayPrices() {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) return {} as Record<string, string>

  const stripe = new Stripe(key)
  const entries = await Promise.all(
    Object.entries(PLAN_PRICE_ENV_KEYS).map(async ([planKey, priceId]) => {
      if (!priceId) return [planKey, null] as const
      try {
        const price = await stripe.prices.retrieve(priceId)
        if (typeof price.unit_amount !== 'number') return [planKey, null] as const
        return [planKey, formatPrice(price.unit_amount / 100)] as const
      } catch {
        return [planKey, null] as const
      }
    }),
  )

  return Object.fromEntries(entries.filter(([, value]) => Boolean(value))) as Record<string, string>
}

// Card copy, prices and allowances are generated from PLAN_CATALOG (PRC-003)
// via lib/billing/planFeatures, so the cards cannot drift from enforcement.
// Checkout keys stay internal: Plus is pro_*, Pro is max_*.
/** $39 rather than $39.00; cents only when there are some. */
function formatPrice(value: number): string {
  return value % 1 === 0 ? `$${value}` : formatUsd(value)
}

const CHECKOUT_KEYS: Record<Exclude<PlanTier, 'free'>, { planKey: string; annualPlanKey: string }> = {
  pro: { planKey: 'pro_monthly', annualPlanKey: 'pro_annual' },
  max: { planKey: 'max_monthly', annualPlanKey: 'max_annual' },
}

function buildPlans(displayPrices: Record<string, string>, features: PlanFeatureOptions): PricingCardProps[] {
  return PLAN_TIERS.map((tier): PricingCardProps => {
    const card = planCardContent(tier, features)
    if (tier === 'free') {
      return {
        tier: card.name,
        price: '$0',
        description: card.tagline,
        tagline: card.tagline,
        inheritsLabel: card.inheritsLabel,
        features: card.features,
        cta: { label: 'Get started free', href: '/auth/signin' },
      }
    }
    const keys = CHECKOUT_KEYS[tier]
    const annual = displayPrices[keys.annualPlanKey] ?? formatPrice(card.annualPrice)
    return {
      tier: card.name,
      price: displayPrices[keys.planKey] ?? formatUsd(card.monthlyPrice),
      annualPrice: annual,
      description: card.tagline,
      tagline: card.tagline,
      inheritsLabel: card.inheritsLabel,
      features: card.features,
      monthlyNote: `or ${annual}/year — save ${card.annualSavingsPercent}%`,
      annualNote: `${formatUsd(card.annualMonthlyEquivalent)}/mo, billed yearly — save ${card.annualSavingsPercent}%`,
      cta: { label: `Choose ${card.name}`, href: '/auth/signin' },
      checkout: { ...keys, mode: 'subscription' },
      ...(tier === 'max' ? { highlighted: true, badge: 'Best value' } : {}),
    }
  })
}

const ENTERPRISE_BULLETS = [
  'Forked and tuned to your workflows, not a configuration screen',
  'Agent-to-agent scheduling across your team, clients, and suppliers',
  'Your branding, your data boundary, your deployment',
  'Volume pricing that does not scale like individual seats',
]

function ordinal(value: number): string {
  const suffix = value % 100 >= 11 && value % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[value % 10] ?? 'th'
  return `${value}${suffix}`
}

const FAQ = [
  {
    q: 'When do weekly limits reset?',
    a: 'Every weekly allowance resets on Monday at 00:00 UTC, and unused allowance does not roll over. ScholarCal shows the reset in your local time when you reach a limit and in Billing settings.',
  },
  {
    q: 'What happens when I reach a limit?',
    a: `The limited action pauses until the reset, or you can upgrade right away. For example, ${PLAN_CATALOG.free.name} includes ${PLAN_CATALOG.free.weekly.meetings} recorded meetings a week, so starting a ${ordinal(PLAN_CATALOG.free.weekly.meetings + 1)} shows an upgrade prompt instead. Everything you already recorded, wrote or scheduled stays available.`,
  },
  {
    q: `What is the difference between ${PLAN_CATALOG.pro.name} and ${PLAN_CATALOG.max.name}?`,
    a: `${PLAN_CATALOG.pro.name} raises every weekly allowance, adds YouTube summaries, and lets you put your own logo and background on your booking page (every plan can share a booking link). ${PLAN_CATALOG.max.name} includes everything in ${PLAN_CATALOG.pro.name} with the highest allowances — ${PLAN_CATALOG.max.weekly.transcriptionMinutes.toLocaleString('en-US')} transcription minutes and ${PLAN_CATALOG.max.weekly.meetings} meetings a week — plus searchable history across your meetings, notes and calendar.`,
  },
  {
    q: 'How does searchable history work?',
    a: `ScholarCal indexes your meetings, notes and calendar on every plan. On ${PLAN_CATALOG.max.name} you can search all of it by meaning, not just keywords, and your AI agents can too. Because indexing already ran, upgrading makes your past history searchable straight away.`,
  },
  {
    q: 'What is the calendar companion?',
    a: `A small robot that lives in your Mac menu bar or Windows system tray, included with ${PLAN_CATALOG.pro.name} and ${PLAN_CATALOG.max.name}. It reminds you before events and deadlines, records a meeting in one click with live captions, and on ${PLAN_CATALOG.max.name} you can ask it about past meetings, like what someone said, with each answer citing the meeting it came from.`,
  },
  {
    q: 'Do AI agents using my API key share these allowances?',
    a: 'Yes. Agents connected through the ScholarCal API or MCP server use the same weekly allowances as the app, and can check what is left with GET /api/public/v1/usage before starting work.',
  },
  {
    q: 'How does annual billing work?',
    a: `Annual ${PLAN_CATALOG.pro.name} costs ${formatUsd(PLAN_CATALOG.pro.annualPrice)} USD and annual ${PLAN_CATALOG.max.name} costs ${formatUsd(PLAN_CATALOG.max.annualPrice)} USD, billed once per year — about two months free compared with paying monthly.`,
  },
  {
    q: 'Does one subscription work in the extension and apps?',
    a: 'Yes. Your ScholarCal plan follows your account across the website, browser extension, and desktop and mobile apps.',
  },
  {
    q: 'Do you offer plans for teams and businesses?',
    a: 'Yes, and they are priced separately from the individual plans above. For companies we can also fork and tune ScholarCal into a private, branded scheduling agent built around your workflows. Book a call and we will scope it with you.',
  },
  {
    q: 'Can I cancel anytime?',
    a: `Yes. You can cancel from Billing settings. You keep paid access through the end of the current billing period, then your account returns to ${PLAN_CATALOG.free.name}.`,
  },
]

export default async function PricingPage() {
  const displayPrices = await getLiveDisplayPrices()
  // Video/playlist rows are only advertised while the feature is switched on (MTG-018).
  const features: PlanFeatureOptions = { videoSummaries: isVideoSummariesEnabledOnServer() }
  const plans = buildPlans(displayPrices, features)
  const comparisonRows = planComparisonRows(features)
  const annualSavingsLabel = `Save up to ${Math.max(planCardContent('pro', features).annualSavingsPercent, planCardContent('max', features).annualSavingsPercent)}%`

  return (
    <>
      <Hero
        title="Simple plans that grow with your week."
        subtitle={`Start free with calendar sync, a shareable booking link, AI scheduling and meeting notes. ${PLAN_CATALOG.pro.name} gives you more of everything and a branded booking page. ${PLAN_CATALOG.max.name} adds the most transcription and searchable history.`}
        primaryCTA={{ label: 'Get started free', href: '/auth/signin' }}
        secondaryCTA={{ label: 'For business', href: '/enterprise' }}
      />

      <section className="container pb-20" aria-labelledby="plans-heading">
        <h2 id="plans-heading" className="sr-only">Plans</h2>
        <Suspense fallback={<div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-3" />}>
          <PricingPlans plans={plans} annualSavingsLabel={annualSavingsLabel} />
        </Suspense>
        <p className="mx-auto mt-8 max-w-2xl text-center text-xs text-muted-foreground">
          Prices in USD. Weekly allowances reset every Monday at 00:00 UTC and do not roll over.
          Your plan works across web, desktop, mobile, the browser extension and your connected AI agents.
        </p>
      </section>

      <section className="border-y bg-muted/40 py-16" aria-labelledby="compare-heading">
        <div className="container max-w-5xl">
          <h2 id="compare-heading" className="mb-2 text-center text-2xl font-bold">Compare plans</h2>
          <p className="mb-8 text-center text-sm text-muted-foreground">Every number here is the allowance ScholarCal enforces each week.</p>
          <div className="overflow-x-auto rounded-xl border bg-background">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[200px]">Feature</TableHead>
                  {PLAN_TIERS.map((tier) => (
                    <TableHead key={tier} className={tier === 'max' ? 'font-semibold text-primary' : undefined}>
                      {PLAN_CATALOG[tier].name}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {comparisonRows.map((row) => (
                  <TableRow key={row.label}>
                    <TableCell className="font-medium">{row.label}</TableCell>
                    {PLAN_TIERS.map((tier) => (
                      <TableCell key={tier} className={tier === 'max' ? 'bg-primary/5' : undefined}>
                        {row.values[tier] === 'Included'
                          ? <Check className="h-4 w-4 text-primary" aria-label="Included" />
                          : row.values[tier] === '—'
                            ? <span className="text-muted-foreground" aria-label="Not included">—</span>
                            : row.values[tier]}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </section>

      {/* Business / B2B — priced separately from the individual plans above. */}
      <section className="container py-16">
        <div className="mx-auto max-w-5xl overflow-hidden rounded-2xl border bg-card/50">
          <div className="grid gap-10 p-8 sm:p-12 lg:grid-cols-[1.1fr_1fr] lg:items-center">
            <div>
              <span className="text-sm font-semibold uppercase tracking-[0.16em] text-[#7C5CFF]">
                For teams and businesses
              </span>
              <h2 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">
                Your own scheduling agent.
              </h2>
              <p className="mt-4 text-muted-foreground">
                Business agreements sit apart from individual pricing. We scope on a call rather
                than pointing you at a table — including forking ScholarCal into a private,
                branded version tuned to how your team actually works.
              </p>
              <ul className="mt-6 space-y-3">
                {ENTERPRISE_BULLETS.map((point) => (
                  <li key={point} className="flex gap-3 text-sm">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#7C5CFF]" />
                    <span className="text-muted-foreground">{point}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border bg-background p-6 sm:p-8">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-5 w-5 text-[#7C5CFF]" />
                <p className="font-semibold">Book a 30-minute call</p>
              </div>
              <p className="mt-3 text-sm text-muted-foreground">
                Pick a time that works for you and we&apos;ll take it from there.
              </p>
              <Button asChild size="lg" className="mt-6 w-full">
                <Link href="/enterprise">See available times</Link>
              </Button>
              <p className="mt-3 text-center text-xs text-muted-foreground">
                No deck. We look at how your team schedules today.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="container max-w-2xl py-16" aria-labelledby="faq-heading">
        <h2 id="faq-heading" className="mb-8 text-center text-2xl font-bold">Questions about plans and limits</h2>
        <Accordion type="single" collapsible className="w-full">
          {FAQ.map((item, index) => (
            <AccordionItem key={item.q} value={`faq-${index}`}>
              <AccordionTrigger className="text-left">{item.q}</AccordionTrigger>
              <AccordionContent>{item.a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>

      <CTASection
        heading="Make ScholarCal part of your week"
        cta={{ label: 'Create free account', href: '/auth/signin' }}
      />

      {/* Just the message form here — the band above already routes to
          /enterprise for booking, and two pickers on one page is confusing. */}
      <section className="container py-16">
        <div className="mx-auto max-w-4xl rounded-2xl border bg-card/30 p-6 sm:p-10">
          <div className="mx-auto max-w-xl">
            <h3 className="text-lg font-semibold">Make an Inquiry</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              Send us a message and we&apos;ll reply by email.
            </p>
            <div className="mt-6">
              <ContactForm source="enterprise" />
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
