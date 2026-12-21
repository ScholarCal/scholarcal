import type { Metadata } from 'next'
import Link from 'next/link'
import { Brain, Bell, GripVertical, Layers, CheckCircle, Mic, NotebookPen, Users, Home, Briefcase, GraduationCap, Code2, Bot } from 'lucide-react'
import { Hero } from '@/components/marketing/Hero'
import { FeatureCard } from '@/components/marketing/FeatureCard'
import { CTASection } from '@/components/marketing/CTASection'
import { ContactForm } from '@/components/marketing/ContactForm'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { SetupRail } from '@/components/marketing/world/SetupRail'
import { BringYourAgent } from '@/components/marketing/world/BringYourAgent'

export const metadata: Metadata = {
  alternates: { canonical: '/product' },
  title: 'Product — ScholarCal',
  description:
    'Explore ScholarCal features: unified calendar sync, AI scheduling, reminders, meetings, notes, and agent-to-agent coordination.',
}

const TWO_DOORS = [
  {
    icon: GraduationCap,
    title: 'Students',
    description: 'Turn Canvas deadlines into study blocks. See assignments, exams, classes and everything else in one calendar, and let the built-in agent plan your week.',
    cta: { label: 'Try ScholarCal free', href: '/auth/signin' },
  },
  {
    icon: Bot,
    title: 'You already run an agent',
    description: 'Connect Claude, Codex, ChatGPT or your own agent over MCP or REST with a scoped, revocable key. ScholarCal is built on open protocols; any agent you authorize can use your calendar.',
    cta: { label: 'Connect your agent', href: '/agents' },
  },
] as const

export default function ProductPage() {
  return (
    <>
      <Hero
        title="Everything you need to own your schedule"
        subtitle="From unified calendar ingestion to AI-powered planning — ScholarCal gives individuals, teams, and businesses the tools to plan with confidence."
        primaryCTA={{ label: 'Get Started Free', href: '/auth/signin' }}
        secondaryCTA={{ label: 'For business', href: '/enterprise' }}
        primaryTone="gold"
      />

      <BringYourAgent />

      {/* Feature deep-dives */}
      <section className="container py-16">
        <h2 className="mb-12 text-center text-2xl font-bold sm:text-3xl">
          Feature Deep Dives
        </h2>
        <div className="marketing-card-grid mx-auto grid max-w-6xl gap-8 md:grid-cols-2">
          <FeatureCard
            icon={Layers}
            title="Unified Calendar Ingestion"
            description="Connect Google Calendar, Microsoft 365, Canvas LMS, and iCal feeds. Incremental sync keeps every source current in one unified, filterable view and flags upstream changes for review."
            accent="blue"
          />
          <FeatureCard
            icon={Brain}
            title="AI Scheduling Assistant"
            description="Describe what you need in natural language. The assistant handles conflict checking across your connected calendars, proposes the best open times, and waits for you to confirm or adjust."
            accent="purple"
          />
          <FeatureCard
            icon={Bell}
            title="Smart Reminders"
            description="Reminders for everything on your calendar — including events synced in from Google, Outlook, Apple, or Canvas. Configurable offsets with quiet hours support."
            accent="purple"
          />
          <FeatureCard
            icon={GripVertical}
            title="Drag-and-Drop Editing"
            description="Move events between time slots with drag-and-drop in week and day views. Changes persist instantly via optimistic updates."
            accent="gold"
          />
          <FeatureCard
            icon={Mic}
            title="Meeting Recording"
            description="Record a lecture or call and get the full transcript plus a summary of it — key concepts, recommendations, and action items."
            accent="blue"
          />
          <FeatureCard
            icon={NotebookPen}
            title="Notes"
            description="Write and keep notes alongside your schedule, with math and rich formatting when you need them."
            accent="purple"
          />
          <FeatureCard
            icon={Users}
            title="Agent-to-Agent Scheduling"
            description="Pair with someone once and the two agents settle a time between themselves — proposing, countering, confirming — without either side reading the other's calendar."
            accent="gold"
          />
          <FeatureCard
            icon={GraduationCap}
            title="Study Tracking"
            description="Log study sessions against a course and see hours per week. Early, and getting better."
            accent="gold"
          />
        </div>
      </section>

      {/* How it works */}
      <section className="border-y bg-muted/40 py-16">
        <div className="container">
          <h2 className="mb-12 text-center text-2xl font-bold sm:text-3xl">
            How It Works
          </h2>
          <div className="grid gap-8 md:grid-cols-3">
            {[
              {
                step: '1',
                title: 'Connect your sources',
                description:
                  'Link Google, Microsoft, Canvas, or import an ICS file. Tokens are stored securely with per-user encryption.',
              },
              {
                step: '2',
                title: 'Review and import',
                description:
                  'Events sync automatically. Review proposed items, resolve conflicts, and filter by source, type, or course.',
              },
              {
                step: '3',
                title: 'Plan with AI',
                description:
                  'Ask the assistant to schedule meetings, build study plans, or draft emails. Confirm with one click.',
              },
            ].map((item) => (
              <Card key={item.step}>
                <CardHeader>
                  <div className="mb-2 flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground text-sm font-bold">
                    {item.step}
                  </div>
                  <CardTitle className="text-lg">{item.title}</CardTitle>
                  <CardDescription>{item.description}</CardDescription>
                </CardHeader>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* Two doors (SEO-006): students, and people who already run an agent. */}
      <section className="container py-16">
        <h2 className="mb-12 text-center text-2xl font-bold sm:text-3xl">
          Two ways in
        </h2>
        <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-2">
          {TWO_DOORS.map(({ icon: Icon, title, description, cta }) => (
            <Card key={title} className="marketing-feature-card flex flex-col">
              <CardHeader className="flex-1">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[#4F8CFF]/25 bg-[#4F8CFF]/10 text-[#77A7FF]">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <CardTitle className="text-lg">{title}</CardTitle>
                <CardDescription className="leading-relaxed">{description}</CardDescription>
                <Link href={cta.href} className="mt-4 inline-block text-sm font-semibold text-primary underline-offset-4 hover:underline">
                  {cta.label} →
                </Link>
              </CardHeader>
            </Card>
          ))}
        </div>
      </section>

      {/* Use cases (restored from before #130, kept beside the two doors) */}
      <section className="container py-16">
        <h2 className="mb-12 text-center text-2xl font-bold sm:text-3xl">
          Built for everyone
        </h2>
        <div className="mt-12 grid gap-6 sm:grid-cols-12">
          <FeatureCard
            icon={GraduationCap}
            title="Students"
            description="Turn Canvas deadlines into study blocks. See assignments, exams, and personal events in one view."
            accent="blue"
            className="sm:col-span-6"
          />
          <FeatureCard
            icon={Briefcase}
            title="Professionals"
            description="Meetings, follow-up emails, and recordings in one place — while you keep working out of Outlook or Google."
            accent="purple"
            className="sm:col-span-6"
          />
          <FeatureCard
            icon={CheckCircle}
            title="Teams"
            description="Shared calendars, Teams meeting links, and scheduling across time zones — all without leaving ScholarCal."
            accent="purple"
            className="sm:col-span-6"
          />
          <FeatureCard
            icon={Home}
            title="Families"
            description="One source of truth for household schedules. Shared calendars keep everyone on the same page."
            accent="gold"
            className="sm:col-span-6"
          />
          <FeatureCard
            icon={Code2}
            title="Developers"
            description="Build agentic workflows via the API, MCP server, and SDK. Automate scheduling, sync pipelines, and calendar-driven automation."
            accent="gold"
            className="sm:col-span-6 sm:col-start-4"
          />
        </div>
      </section>

      {/* Getting started sits at the foot, after the features have made the case.
          Shared verbatim with /world — both are funnel pages, and this is the one
          section that answers "what do I actually do after signing up". */}
      <SetupRail />

      <CTASection
        heading="See it in action"
        description="Create your free account and connect your first calendar in under a minute."
        cta={{ label: 'Get Started Free', href: '/auth/signin' }}
      />

      {/* A way to reach us that does not require signing up or booking. */}
      <section className="container pb-16">
        <div className="mx-auto max-w-2xl rounded-2xl border bg-card/30 p-6 sm:p-10">
          <h3 className="text-lg font-semibold">Make an Inquiry</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            Send us a message and we&apos;ll reply by email.
          </p>
          <div className="mt-6">
            <ContactForm source="contact" />
          </div>
        </div>
      </section>
    </>
  )
}
