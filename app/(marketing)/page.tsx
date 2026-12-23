import { CalendarCompanion } from '@/components/marketing/CalendarCompanion'
import { BookOpen, Calendar, Bell, Mic, Link2, MonitorSmartphone, Brain, Shield, Zap, Mail } from 'lucide-react'
import { JsonLd, softwareApplication, storefrontMetadata } from '@/lib/marketing/storefront'
import { AppearanceControls } from '@/components/marketing/HomeAppearance'
import { Hero } from '@/components/marketing/Hero'
import { FeatureCard } from '@/components/marketing/FeatureCard'
import { CTASection } from '@/components/marketing/CTASection'
import { AiOrbBackground } from '@/components/marketing/AiOrbBackground'
import { HolographicCalendar3D } from '@/components/marketing/HolographicCalendar3D'
import { HomePillars } from '@/components/marketing/HomePillars'
import { IntegrationsMarquee } from '@/components/marketing/IntegrationsMarquee'
import { BringYourAgent } from '@/components/marketing/world/BringYourAgent'
import { InstallCommands } from '../../src/components/marketing/InstallCommands'
import { Button } from '@/components/ui/button'
import { chromeExtensionListingUrl } from '../../src/lib/chromeExtension'
import { SetupRail } from '@/components/marketing/world/SetupRail'

// Both titles and both descriptions stay: the original (pre-#130) pair and the
// agent-first pair. The <title> holds both titles; the description holds both.
export const metadata = storefrontMetadata('/',
  'ScholarCal — Your Personal AI Scheduling Agent. Give your agent a calendar.',
  'ScholarCal is a personal AI agent that manages your calendar, drafts and cleans emails, and helps you schedule what matters. ScholarCal is the calendar you and your AI agent both use. Plan your week from Canvas, Google Calendar and Outlook, or connect Claude, Codex or your own agent over MCP or REST.',
)

const introduction = {
  title: 'Meet ScholarCal: your personal AI scheduling agent.',
  subtitle: 'ScholarCal unifies your calendars, drafts and cleans email replies, and helps you schedule faster with less back-and-forth.',
}

export default function HomePage() {
  return (
    <>
      <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Organization', name: 'ScholarCal', url: 'https://scholarcal.com/' }} />
      <JsonLd data={softwareApplication} />
      {/* Keep the original server-rendered name and purpose for OAuth review. */}
      <p className="sr-only">
        {introduction.title} {introduction.subtitle}
      </p>
      <Hero
        title="Give your agent a calendar."
        subtitle="No agent yet? ScholarCal comes with one. It plans your week from Canvas, Google and Outlook, and it asks before it writes."
        alternate={introduction}
        showDiscord
        primaryCTA={{ label: 'Try ScholarCal Free', href: '/auth/signin' }}
        secondaryCTA={{ label: 'Download Desktop App', href: '/download' }}
        agentLink={{ label: 'Already run Claude, Codex or your own agent? Connect it.', href: '/agents' }}
        background={<><AiOrbBackground /><AppearanceControls /></>}
        leftSlot={<CalendarCompanion />}
        rightSlot={<HolographicCalendar3D />}
      />

      <HomePillars />

      <BringYourAgent />

      <section className="py-12">
        <div className="container">
          <h2 className="mb-8 text-center text-2xl font-bold sm:text-3xl">
            Your week in one calendar
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FeatureCard
              icon={Calendar}
              title="Classes, work and deadlines"
              description="See Canvas assignments, Google Calendar and Outlook meetings side by side."
              accent="blue"
            />
            <FeatureCard
              icon={BookOpen}
              title="Study plans that fit"
              description="Ask for three study sessions before Friday. Review open times and confirm the plan."
              accent="purple"
            />
            <FeatureCard
              icon={Bell}
              title="Reminders on your terms"
              description="Set a default reminder or choose an earlier alert for an exam or interview."
              accent="gold"
            />
            <FeatureCard
              icon={Mic}
              title="Meeting notes"
              description="Record a lecture or call, then review the transcript, summary and action items."
              accent="green"
            />
            <FeatureCard
              icon={Link2}
              title="Booking links"
              description="Share a booking link so guests can pick an open time without a ScholarCal account."
              accent="purple"
            />
            <FeatureCard
              icon={MonitorSmartphone}
              title="At your desk or on the go"
              description="Use the desktop companion while you work and check your schedule in the iPhone app."
              accent="blue"
            />
          </div>
        </div>
      </section>

      {/* Core benefits (restored from before #130, kept beside the grid above) */}
      <section className="py-16">
        <div className="container">
          <h2 className="mb-8 text-center text-2xl font-bold sm:text-3xl">
            Why ScholarCal?
          </h2>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            <FeatureCard
              icon={BookOpen}
              title="Auto-Build Study Plans"
              description="Import Canvas deadlines and let AI generate study blocks that fit around your existing schedule."
              accent="blue"
            />
            <FeatureCard
              icon={Mail}
              title="Draft & Clean Email Replies"
              description="Generate polished replies, clean up rough drafts, and send scheduling responses in your tone."
              accent="purple"
            />
            <FeatureCard
              icon={Calendar}
              title="Unified Multi-Calendar View"
              description="See personal, school, and team events together from Google, Microsoft, Canvas, and iCal feeds."
              accent="gold"
            />
          </div>
        </div>
      </section>

      <IntegrationsMarquee />

      {/* Trust row (restored from before #130) */}
      <section className="container py-16">
        <div className="grid gap-8 sm:grid-cols-3">
          <FeatureCard
            icon={Shield}
            title="Secure by Default"
            description="OAuth-based linking, encryption in transit and at rest, and access switched off the moment you disconnect."
            accent="green"
          />
          <FeatureCard
            icon={Brain}
            title="AI That Asks First"
            description="The assistant proposes, you confirm. No event is written without your approval."
            accent="purple"
          />
          <FeatureCard
            icon={Zap}
            title="Real-Time Sync"
            description="Changes from Google, Microsoft, and Canvas sync automatically on a 15-minute cycle."
            accent="blue"
          />
        </div>
      </section>

      <SetupRail />

      {/* Chrome extension and npx commands (SEO-009) */}
      <section className="py-16" aria-labelledby="get-scholarcal">
        <div className="container grid max-w-5xl gap-12 lg:grid-cols-2">
          <div>
            <h2 id="get-scholarcal" className="text-2xl font-bold sm:text-3xl">ScholarCal in Chrome</h2>
            <p className="mt-4 text-muted-foreground">
              Open your calendar, notes and assistant from any tab, and schedule study time from a Canvas assignment.
            </p>
            <Button asChild className="mt-6">
              <a
                href={chromeExtensionListingUrl(process.env.NEXT_PUBLIC_CHROME_EXTENSION_URL)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Add ScholarCal to Chrome (opens the Chrome Web Store in a new tab)"
              >
                Add to Chrome
              </a>
            </Button>
          </div>
          <div className="min-w-0 rounded-2xl border bg-card/80 p-6">
            <h2 className="mb-6 text-2xl font-bold sm:text-3xl">ScholarCal in your terminal</h2>
            <InstallCommands />
          </div>
        </div>
      </section>

      <CTASection
        heading="Ready to delegate your schedule to ScholarCal?"
        description="Join early users using ScholarCal to plan faster and communicate better."
        alternate={{
          heading: 'Plan your next week',
          description: 'Connect a calendar and ask ScholarCal to find time for what matters.',
        }}
        cta={{ label: 'Get Started Free', href: '/auth/signin' }}
      />
    </>
  )
}
