import type { Metadata } from 'next'
import { BookOpen, Calendar, CalendarClock, Cloud, FileText, MessageSquare, NotebookPen, Server, Video } from 'lucide-react'
import { Hero } from '@/components/marketing/Hero'
import { CTASection } from '@/components/marketing/CTASection'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'

export const metadata: Metadata = {
  alternates: { canonical: '/integrations' },
  title: 'Integrations — ScholarCal',
  description:
    'Connect Canvas LMS, Google Calendar, Microsoft 365, Calendly, Zoom, CalDAV, TimeTree, Slack, Notion, and iCal feeds to ScholarCal.',
}

const INTEGRATIONS = [
  {
    icon: BookOpen,
    name: 'Canvas LMS',
    description: 'Import assignments, quizzes, and calendar events from Canvas. Read-only — ScholarCal never writes to your LMS.',
    details: [
      'Assignments with due dates and submission status',
      'Calendar events from all enrolled courses',
      'Course-level filtering and color coding',
      'Token stored per-user with RLS enforcement',
    ],
  },
  {
    icon: Calendar,
    name: 'Google Calendar',
    description: 'Two-way sync with Google Calendar. Import events, export ScholarCal events, and create Google Meet links.',
    details: [
      'Full and incremental (delta) sync',
      'Multi-calendar support',
      'Gmail sending with OAuth scope upgrade',
      'Token refresh with optimistic locking',
    ],
  },
  {
    icon: Cloud,
    name: 'Microsoft 365',
    description: 'Sync Outlook calendars, create Teams meetings, and send email via Microsoft Graph API.',
    details: [
      'Outlook calendar events with delta sync',
      'Teams meeting link creation',
      'Outlook mail sending',
      'Windows timezone normalization',
    ],
  },
  {
    icon: FileText,
    name: 'iCal / ICS',
    description: 'Import and export standard .ics files. Subscribe to ScholarCal events from any calendar app.',
    details: [
      'Import .ics files with line folding and TZID support',
      'Export feed via unique token URL',
      'Subscribe from Apple Calendar, Thunderbird, etc.',
      'No authentication required for feed access',
    ],
  },
  {
    icon: CalendarClock,
    name: 'Calendly',
    // Read-only is the honest framing and the better story: ScholarCal blocks
    // the time on the calendar Calendly already checks, so the protection works
    // without ScholarCal needing write access to the booking page.
    description: 'Read your Calendly busy times so ScholarCal never proposes a slot someone has already booked.',
    details: [
      'Busy times merged from Calendly bookings and its connected calendars',
      'Availability requests chunked to respect the 7-day range limit',
      'Fails closed — an unreachable Calendly is never read as free time',
      'ScholarCal blocks time on your Google or Microsoft calendar, which Calendly checks for conflicts',
    ],
  },
  {
    icon: Server,
    name: 'CalDAV',
    description: 'Connect any standards-compliant CalDAV server, including self-hosted and university calendars.',
    details: [
      'Discovery of calendar collections on the server',
      'Per-calendar sync toggles',
      'Credentials stored per-user with RLS enforcement',
      'Works alongside Google and Microsoft without duplicating events',
    ],
  },
  {
    icon: Video,
    name: 'Zoom',
    description: 'Attach Zoom meetings to ScholarCal events alongside Google Meet and Teams links.',
    details: [
      'OAuth connection scoped to meeting creation',
      'Meeting link returned with the event',
      'Event creation still succeeds if the link cannot be created',
    ],
  },
  {
    icon: Calendar,
    name: 'TimeTree',
    description: 'Import a shared TimeTree calendar into ScholarCal as a read-only feed.',
    details: [
      'Connect with the calendar’s TimeTree iCal URL',
      'Shared family and group events appear alongside your own',
      'Syncs automatically with your other feeds',
      'One-way: TimeTree publishes no public write API, so ScholarCal never writes back',
    ],
  },
  {
    icon: MessageSquare,
    name: 'Slack',
    description: 'Let the assistant search Slack, read threads, and post messages through a Slack MCP server.',
    details: [
      'Search messages and read threads for scheduling context',
      'Post messages and thread replies',
      'Per-tool allowlist you control, with confirmation before each call',
      'Connected as an MCP server, so credentials stay in your workspace',
    ],
  },
  {
    icon: NotebookPen,
    name: 'Notion',
    description: 'Search, read, create, and update Notion pages from the assistant through a Notion MCP server.',
    details: [
      'Search and read pages for context when planning',
      'Create and update pages from a scheduling workflow',
      'Per-tool allowlist you control, with confirmation before each call',
      'Connected as an MCP server, so credentials stay in your workspace',
    ],
  },
]

export default function IntegrationsPage() {
  return (
    <>
      <Hero
        title="Connect everything"
        subtitle="ScholarCal integrates with the tools you already use. Set up in minutes, sync automatically."
        primaryCTA={{ label: 'Get Started Free', href: '/auth/signin' }}
        secondaryCTA={{ label: 'View API Docs', href: '/docs/api' }}
      />

      <section className="container py-16">
        <div className="grid gap-8">
          {INTEGRATIONS.map((integration) => (
            <Card key={integration.name}>
              <CardHeader className="flex flex-row items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                  <integration.icon className="h-6 w-6 text-primary" />
                </div>
                <div>
                  <CardTitle>{integration.name}</CardTitle>
                  <CardDescription className="mt-1">
                    {integration.description}
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {integration.details.map((detail) => (
                    <li
                      key={detail}
                      className="flex items-start gap-2 text-sm text-muted-foreground"
                    >
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                      {detail}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <CTASection
        heading="Ready to connect your calendars?"
        description="Set up your first integration in under a minute."
        cta={{ label: 'Get Started Free', href: '/auth/signin' }}
      />
    </>
  )
}
