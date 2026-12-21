import type { Metadata } from 'next'
import Link from 'next/link'
import { CodeBlock } from '@/components/marketing/CodeBlock'
import { ApiKeyFileSetup } from '@/components/marketing/ApiKeyFileSetup'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export const metadata: Metadata = {
  alternates: { canonical: '/docs/api' },
  title: 'API Reference — ScholarCal',
  description:
    'ScholarCal REST API reference: authentication, events, scheduling, settings, mail, and calendar feeds.',
}

const TOC = [
  { id: 'auth', label: 'Authentication' },
  { id: 'events', label: 'Events' },
  { id: 'scheduling', label: 'AI Scheduling' },
  { id: 'unified', label: 'Unified Events' },
  { id: 'settings', label: 'Settings' },
  { id: 'mail', label: 'Mail' },
  { id: 'calendar-feed', label: 'Calendar Feed' },
]

export default function ApiReferencePage() {
  return (
    <div className="container py-16">
      <div className="flex gap-12">
        {/* Sidebar TOC */}
        <nav className="hidden w-48 shrink-0 lg:block">
          <div className="sticky top-24">
            <h3 className="mb-3 text-sm font-semibold">On This Page</h3>
            <ul className="space-y-2">
              {TOC.map((item) => (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>

        {/* Content */}
        <div className="min-w-0 flex-1 space-y-16">
          <div>
            <h1 className="text-3xl font-bold">API Reference</h1>
            <p className="mt-4 text-muted-foreground">
              The ScholarCal REST API lets you create events, trigger AI scheduling,
              manage settings, and more. All endpoints require authentication via
              Supabase session cookies or an API key.
            </p>
          </div>

          {/* Auth */}
          <section id="auth">
            <h2 className="mb-4 text-2xl font-bold">Authentication</h2>
            <p className="mb-4 text-muted-foreground">
              ScholarCal uses Supabase Auth. Browser clients authenticate via
              session cookies (set automatically after OAuth sign-in). Server-to-server
              clients should pass an API key as a Bearer token.
            </p>
            <ApiKeyFileSetup />
            <Tabs defaultValue="curl">
              <TabsList>
                <TabsTrigger value="curl">curl</TabsTrigger>
                <TabsTrigger value="js">JavaScript</TabsTrigger>
              </TabsList>
              <TabsContent value="curl">
                <CodeBlock
                  language="bash"
                  code={`curl -H "Authorization: Bearer $SCHOLARCAL_API_KEY" \\
  https://scholarcal.com/api/events`}
                />
              </TabsContent>
              <TabsContent value="js">
                <CodeBlock
                  language="javascript"
                  code={`const res = await fetch('https://scholarcal.com/api/events', {
  headers: { Authorization: 'Bearer ' + process.env.SCHOLARCAL_API_KEY },
});
const data = await res.json();`}
                />
              </TabsContent>
            </Tabs>
          </section>

          {/* Events */}
          <section id="events">
            <h2 className="mb-4 text-2xl font-bold">Events</h2>

            <h3 className="mb-2 mt-6 text-lg font-semibold">POST /api/events/create</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              Create a new event with conflict checking.
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Parameter</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Required</TableHead>
                  <TableHead>Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow><TableCell>title</TableCell><TableCell>string</TableCell><TableCell>Yes</TableCell><TableCell>Event title</TableCell></TableRow>
                <TableRow><TableCell>start_time</TableCell><TableCell>ISO 8601</TableCell><TableCell>Yes</TableCell><TableCell>Start time</TableCell></TableRow>
                <TableRow><TableCell>end_time</TableCell><TableCell>ISO 8601</TableCell><TableCell>Yes</TableCell><TableCell>End time</TableCell></TableRow>
                <TableRow><TableCell>description</TableCell><TableCell>string</TableCell><TableCell>No</TableCell><TableCell>Event description</TableCell></TableRow>
                <TableRow><TableCell>location</TableCell><TableCell>string</TableCell><TableCell>No</TableCell><TableCell>Location</TableCell></TableRow>
                <TableRow><TableCell>color</TableCell><TableCell>#hex</TableCell><TableCell>No</TableCell><TableCell>Display color</TableCell></TableRow>
                <TableRow><TableCell>force</TableCell><TableCell>boolean</TableCell><TableCell>No</TableCell><TableCell>Skip conflict check</TableCell></TableRow>
              </TableBody>
            </Table>
            <Tabs defaultValue="curl" className="mt-4">
              <TabsList>
                <TabsTrigger value="curl">curl</TabsTrigger>
                <TabsTrigger value="js">JavaScript</TabsTrigger>
              </TabsList>
              <TabsContent value="curl">
                <CodeBlock
                  language="bash"
                  code={`curl -X POST /api/events/create \\
  -H "Content-Type: application/json" \\
  -d '{"title":"Team standup","start_time":"2026-03-01T09:00:00Z","end_time":"2026-03-01T09:30:00Z"}'`}
                />
              </TabsContent>
              <TabsContent value="js">
                <CodeBlock
                  language="javascript"
                  code={`const res = await fetch('/api/events/create', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    title: 'Team standup',
    start_time: '2026-03-01T09:00:00Z',
    end_time: '2026-03-01T09:30:00Z',
  }),
});`}
                />
              </TabsContent>
            </Tabs>

            <h3 className="mb-2 mt-8 text-lg font-semibold">PATCH /api/events</h3>
            <p className="mb-2 text-sm text-muted-foreground">
              Update an existing event. Pass the event <code>id</code> plus any fields to update.
            </p>

            <h3 className="mb-2 mt-8 text-lg font-semibold">DELETE /api/events?id=UUID</h3>
            <p className="text-sm text-muted-foreground">
              Delete an event by ID.
            </p>
          </section>

          {/* Scheduling */}
          <section id="scheduling">
            <h2 className="mb-4 text-2xl font-bold">AI Scheduling</h2>

            <h3 className="mb-2 mt-6 text-lg font-semibold">POST /api/assistant/schedule</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              Send a natural language message to the AI assistant. Returns a proposed event,
              study plan, email draft, or direct confirmation depending on intent.
            </p>
            <CodeBlock
              language="bash"
              code={`curl -X POST /api/assistant/schedule \\
  -H "Content-Type: application/json" \\
  -d '{"message":"Schedule a study session for calc tomorrow 3-5pm","history":[]}'`}
            />

            <h3 className="mb-2 mt-8 text-lg font-semibold">POST /api/assistant/confirm</h3>
            <p className="text-sm text-muted-foreground">
              Confirm a proposed event from the schedule endpoint. Performs conflict checking
              and writes to the database.
            </p>
          </section>

          {/* Unified */}
          <section id="unified">
            <h2 className="mb-4 text-2xl font-bold">Unified Events</h2>

            <h3 className="mb-2 mt-6 text-lg font-semibold">GET /api/unified/events</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              Fetch events from all sources (local, Google, Microsoft, Canvas) with filtering.
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Query Param</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow><TableCell>start</TableCell><TableCell>ISO 8601</TableCell><TableCell>Window start</TableCell></TableRow>
                <TableRow><TableCell>end</TableCell><TableCell>ISO 8601</TableCell><TableCell>Window end</TableCell></TableRow>
                <TableRow><TableCell>source</TableCell><TableCell>string</TableCell><TableCell>all, local, google, canvas, microsoft</TableCell></TableRow>
                <TableRow><TableCell>source_type</TableCell><TableCell>string</TableCell><TableCell>assignment, event, or all</TableCell></TableRow>
              </TableBody>
            </Table>

            <h3 className="mb-2 mt-8 text-lg font-semibold">POST /api/unified/sync</h3>
            <p className="text-sm text-muted-foreground">
              Trigger a sync for a specific provider (canvas, google, or microsoft).
            </p>
          </section>

          {/* Settings */}
          <section id="settings">
            <h2 className="mb-4 text-2xl font-bold">Settings</h2>

            <h3 className="mb-2 mt-6 text-lg font-semibold">GET /api/settings</h3>
            <p className="mb-2 text-sm text-muted-foreground">
              Retrieve current user settings. Creates defaults on first call.
            </p>

            <h3 className="mb-2 mt-6 text-lg font-semibold">PATCH /api/settings</h3>
            <p className="text-sm text-muted-foreground">
              Update user settings. Accepts any subset of settings fields.
            </p>
          </section>

          {/* Mail */}
          <section id="mail">
            <h2 className="mb-4 text-2xl font-bold">Mail</h2>

            <h3 className="mb-2 mt-6 text-lg font-semibold">POST /api/mail/send</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              Send an email via Gmail or Outlook. Requires the appropriate OAuth scope.
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Parameter</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Required</TableHead>
                  <TableHead>Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow><TableCell>to</TableCell><TableCell>string[]</TableCell><TableCell>Yes</TableCell><TableCell>Recipient emails</TableCell></TableRow>
                <TableRow><TableCell>subject</TableCell><TableCell>string</TableCell><TableCell>Yes</TableCell><TableCell>Email subject</TableCell></TableRow>
                <TableRow><TableCell>body</TableCell><TableCell>string</TableCell><TableCell>Yes</TableCell><TableCell>Email body (plain text)</TableCell></TableRow>
                <TableRow><TableCell>provider</TableCell><TableCell>string</TableCell><TableCell>Yes</TableCell><TableCell>gmail or microsoft</TableCell></TableRow>
              </TableBody>
            </Table>
          </section>

          {/* Calendar Feed */}
          <section id="calendar-feed">
            <h2 className="mb-4 text-2xl font-bold">Calendar Feed</h2>

            <h3 className="mb-2 mt-6 text-lg font-semibold">GET /api/calendar/ical?token=FEED_TOKEN</h3>
            <p className="mb-2 text-sm text-muted-foreground">
              Export your events as an iCal feed. The feed token is generated in Settings.
              No authentication required — the token acts as the credential.
            </p>

            <h3 className="mb-2 mt-6 text-lg font-semibold">POST /api/calendar/import</h3>
            <p className="text-sm text-muted-foreground">
              Import events from an .ics file. Accepts multipart form data or raw text/calendar body.
            </p>
          </section>

          <div className="border-t pt-8">
            <p className="text-sm text-muted-foreground">
              Need help?{' '}
              <Link href="/contact" className="text-primary underline underline-offset-4">
                Contact support
              </Link>
              . See also:{' '}
              <Link href="/docs/agent-skills" className="text-primary underline underline-offset-4">
                Agent Skills Reference
              </Link>
              {' '}&middot;{' '}
              <Link href="/docs/sdk" className="text-primary underline underline-offset-4">
                SDK documentation
              </Link>
              .
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
