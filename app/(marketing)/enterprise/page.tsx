import type { Metadata } from 'next'
import { GitFork, Lock, Plug, Sparkles } from 'lucide-react'
import { EnterpriseBooking } from '@/components/marketing/world/EnterpriseBooking'
import { ContactForm } from '@/components/marketing/ContactForm'

export const metadata: Metadata = {
  alternates: { canonical: '/enterprise' },
  title: 'ScholarCal for Business — Book a Call',
  description:
    'ScholarCal forked and tuned for your company: a private scheduling agent built around your workflows. Book a 30-minute call.',
}

const OFFERINGS = [
  {
    icon: GitFork,
    title: 'A fork, tuned to you',
    body: 'We branch ScholarCal into a private version shaped around your workflows, your vocabulary, and your systems of record — not a configuration screen, an actual build.',
  },
  {
    icon: Plug,
    title: 'Agent-to-agent backend',
    body: 'Underneath the calendar, ScholarCal is an A2A communication layer. Your agents can negotiate with partners, clients, and suppliers without exposing either calendar.',
  },
  {
    icon: Lock,
    title: 'Your data boundary',
    body: 'OAuth-based linking, encryption in transit and at rest, and access switched off on disconnect. Scheduling happens without either side reading the other’s calendar contents.',
  },
  {
    icon: Sparkles,
    title: 'Your brand on it',
    body: 'Shipped under your name, in your interface, for your team — with the meeting capture, notes, and study or project tracking you actually use.',
  },
]

export default function EnterprisePage() {
  return (
    <>
      <section className="container py-16 sm:py-24">
        <div className="mx-auto max-w-3xl text-center">
          <span className="text-sm font-semibold uppercase tracking-[0.16em] text-[#7C5CFF]">
            ScholarCal for business
          </span>
          <h1 className="mt-4 text-4xl font-bold tracking-tight sm:text-5xl">
            Your own scheduling agent.
          </h1>
          <p className="mt-6 text-lg leading-relaxed text-muted-foreground">
            Business agreements sit separately from individual pricing. Tell us what your team
            needs and we&apos;ll scope it on a call — including forking ScholarCal into a
            personalized version tuned to your business.
          </p>
        </div>

        <div className="mx-auto mt-16 grid max-w-5xl gap-6 sm:grid-cols-2">
          {OFFERINGS.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-xl border bg-card/50 p-6">
              <Icon className="h-6 w-6 text-[#7C5CFF]" />
              <h2 className="mt-4 font-semibold">{title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="book" className="border-t bg-background py-16 sm:py-24">
        <div className="container">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Book a call</h2>
            <p className="mt-4 text-muted-foreground">
              Thirty minutes, no deck. We&apos;ll look at how your team schedules today and what a
              tuned ScholarCal would change.
            </p>
          </div>
          <div className="mx-auto mt-12 max-w-4xl rounded-2xl border bg-card/40 p-6 sm:p-10">
            <EnterpriseBooking />
          </div>

          {/* Not everyone wants to commit to a slot on a first touch — asking a
              question should not require booking a meeting. */}
          <div className="mx-auto mt-10 max-w-4xl rounded-2xl border bg-card/40 p-6 sm:p-10">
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
        </div>
      </section>
    </>
  )
}
