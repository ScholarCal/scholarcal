import type { Metadata } from 'next'
import { Building2, Check, Handshake, Lock, Palette, Plug, RefreshCw } from 'lucide-react'
import { EnterpriseBooking } from '@/components/marketing/world/EnterpriseBooking'
import { ContactForm } from '@/components/marketing/ContactForm'

export const metadata: Metadata = {
  alternates: { canonical: '/enterprise' },
  title: 'ScholarCal for Business — Organization Workspaces',
  description:
    'ScholarCal for organizations: a managed, multi-tenant workspace for your team’s calendars, meetings and AI agents, with dedicated infrastructure options. Book a 30-minute call.',
}

// SEO-012: organizations get a configured workspace on one shared platform.
// Anything not live yet is labeled early access.
const OFFERINGS = [
  {
    icon: Building2,
    title: 'A workspace built around your organization',
    body: 'Your team, shared calendars and meetings in one organizational workspace, configured to your workflows, vocabulary and permissions. Choose the modules that matter to your team: scheduling, meeting capture, notes and agent access.',
  },
  {
    icon: Plug,
    title: 'Agent-to-agent infrastructure',
    body: 'Underneath the calendar, ScholarCal is an A2A communication layer. Your organization’s agents coordinate meetings with clients, partners and suppliers without exposing either calendar. Built on open protocols; any agent you authorize can use your calendar.',
  },
  {
    icon: Lock,
    title: 'Your organization, your data',
    body: 'OAuth-based linking, encryption in transit and at rest, row-level security in the database, and access switched off on disconnect. Dedicated database options are available for organizations with stricter isolation requirements.',
  },
  {
    icon: Palette,
    title: 'Your brand and identity',
    body: 'Your logo and background on booking pages today. A dedicated subdomain or your own domain for the workspace is in early access.',
  },
  {
    icon: RefreshCw,
    title: 'Managed and always current',
    body: 'We run the platform: hosting, updates, security patches and monitoring. One codebase serves every organization, so each improvement to scheduling, meeting capture and agent infrastructure reaches your workspace the day it ships.',
  },
  {
    icon: Handshake,
    title: 'Agreements that fit your team',
    body: 'Business agreements sit separately from individual pricing and are shaped around your team’s size, the modules you enable, agent and AI usage, infrastructure and support needs.',
  },
]

const DEPLOYMENTS = [
  {
    name: 'Managed Cloud',
    audience: 'For teams and growing organizations',
    items: [
      'Organizational workspace on our multi-tenant cloud',
      'Configurable modules and agent access',
      'Booking-page branding',
      'Organization subdomain (early access)',
      'Managed updates, backups and monitoring',
    ],
  },
  {
    name: 'Dedicated Enterprise',
    audience: 'For organizations that need stronger isolation',
    items: [
      'Everything in Managed Cloud',
      'Dedicated database',
      'Custom domain (early access)',
      'Dedicated deployment option',
      'Custom integrations and contractual support',
    ],
  },
]

export default function EnterprisePage() {
  return (
    <>
      <section className="container py-16 sm:py-24">
        <div className="mx-auto max-w-3xl text-center">
          <span className="text-sm font-semibold uppercase tracking-[0.16em] text-[#7C5CFF]">
            ScholarCal for organizations
          </span>
          <h1 className="mt-4 text-4xl font-bold tracking-tight sm:text-5xl">
            Your organization. Your agents. Your ScholarCal.
          </h1>
          <p className="mt-6 text-lg leading-relaxed text-muted-foreground">
            Bring your team&apos;s calendars, meetings and AI agents together in one workspace on
            ScholarCal&apos;s managed, multi-tenant platform, configured around how your
            organization operates. Tell us what your team needs and we&apos;ll scope it on a call.
          </p>
        </div>

        <div className="mx-auto mt-16 grid max-w-5xl gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {OFFERINGS.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-xl border bg-card/50 p-6">
              <Icon className="h-6 w-6 text-[#7C5CFF]" />
              <h2 className="mt-4 font-semibold">{title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="deployment" className="border-t bg-background py-16 sm:py-24">
        <div className="container">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Flexible deployment options
            </h2>
            <p className="mt-4 text-muted-foreground">
              Start on our managed cloud, or choose dedicated infrastructure for your
              organization&apos;s technical, operational and security requirements.
            </p>
          </div>
          <div className="mx-auto mt-12 grid max-w-4xl gap-6 sm:grid-cols-2">
            {DEPLOYMENTS.map(({ name, audience, items }) => (
              <div key={name} className="rounded-2xl border bg-card/40 p-6 sm:p-8">
                <h3 className="text-xl font-semibold">{name}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{audience}</p>
                <ul className="mt-6 space-y-3">
                  {items.map((item) => (
                    <li key={item} className="flex items-start gap-3 text-sm">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#7C5CFF]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="book" className="border-t bg-background py-16 sm:py-24">
        <div className="container">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Let&apos;s talk about your organization
            </h2>
            <p className="mt-4 text-muted-foreground">
              Thirty minutes, no deck. We&apos;ll look at how your team schedules today, which
              modules and deployment option fit, and how ScholarCal can support your workflows
              and AI agents.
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
