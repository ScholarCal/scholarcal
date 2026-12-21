import Link from 'next/link'
import type { Metadata } from 'next'
import { FeedbackBox } from '@/components/FeedbackBox'
import { Bell, CalendarDays, CreditCard, FileUp, HelpCircle, Link2, Users } from 'lucide-react'

export const metadata: Metadata = {
  alternates: { canonical: '/help' },
  title: 'Help Center — ScholarCal',
  description: 'Get help with Calendar connections, imports, notifications, shared calendars, billing, and the ScholarCal assistant.',
}

const topics = [
  {
    id: 'canvas', icon: Link2, title: 'Connect Canvas',
    body: <>Canvas is connected with a private calendar-feed URL, not your school password. In Canvas, open <strong>Calendar → Calendar Feed</strong>, copy the feed URL, then paste it in ScholarCal under <strong>Settings → Integrations → Canvas iCal Feed</strong>. Only assignments and due dates published in that Canvas calendar feed can sync.</>,
  },
  {
    id: 'imports', icon: FileUp, title: 'Import a schedule or syllabus',
    body: <>Upload a PDF, image, CSV, or calendar file in the assistant and tell it what to create. If a PDF has no readable text, use a clearer scan or paste the relevant deadlines. Review the proposed events before confirming them.</>,
  },
  {
    id: 'calendar', icon: CalendarDays, title: 'Events and calendar sync',
    body: <>If an event does not appear, refresh the calendar and check its date, timezone, and selected calendar. Connected calendars can take a short time to sync. Events that fail to save remain unsaved; retry after checking the message shown in the assistant or event editor.</>,
  },
  {
    id: 'notifications', icon: Bell, title: 'Notifications and reminders',
    body: <>Use the bell beside Your Calendar to see invitations and reminders. Enable browser or mobile notifications in Settings. On iPhone, also allow notifications for ScholarCal in iOS Settings; Focus and Scheduled Summary can delay non-urgent notifications.</>,
  },
  {
    id: 'sharing', icon: Users, title: 'Shared calendars and invitations',
    body: <>Choose Viewer or Editor before sending a shared-calendar invitation. Invitations can be accepted or declined from the bell or assistant. If an invitation email is delayed, the recipient can still use the link you sent.</>,
  },
  {
    id: 'billing', icon: CreditCard, title: 'Billing and subscriptions',
    body: <>Choose a plan from the pricing page to continue to Stripe’s secure checkout. If checkout cannot start, refresh the page, sign in again, and retry. Open a ticket below with the approximate time and plan if the problem continues.</>,
  },
]

export default function HelpPage() {
  return (
    <div className="container px-4 py-14 md:px-6 md:py-20">
      <div className="mx-auto max-w-3xl text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><HelpCircle className="h-6 w-6" /></div>
        <h1 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl">ScholarCal Help Center</h1>
        <p className="mt-4 text-muted-foreground">Clear steps for the most common setup and calendar questions.</p>
      </div>
      <div className="mx-auto mt-8 max-w-2xl"><FeedbackBox /></div>
      <div className="mx-auto mt-12 grid max-w-4xl gap-5 sm:grid-cols-2">
        {topics.map(({ id, icon: Icon, title, body }) => (
          <section id={id} key={id} className="scroll-mt-24 rounded-2xl border bg-card/80 p-6 shadow-sm">
            <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2 className="mt-4 text-lg font-semibold">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{body}</p>
          </section>
        ))}
      </div>
      <div className="mx-auto mt-10 max-w-4xl rounded-2xl border bg-card/80 p-6 text-center">
        <h2 className="font-semibold">Still need help?</h2>
        <p className="mt-2 text-sm text-muted-foreground">Ask the ScholarCal assistant what happened, including the event, calendar, or file involved. Our agents reply to support tickets.</p>
        <Link href="/contact" className="mt-4 inline-flex text-sm font-medium text-primary underline underline-offset-4">Contact ScholarCal support</Link>
      </div>
    </div>
  )
}
