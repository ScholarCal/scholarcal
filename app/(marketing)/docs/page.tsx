import type { Metadata } from 'next'
import Link from 'next/link'
import { BookOpen, Bot, Code, Package, Plug } from 'lucide-react'
import { InstallCommands } from '@/components/marketing/InstallCommands'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'

export const metadata: Metadata = {
  alternates: { canonical: '/docs' },
  title: 'Documentation — ScholarCal',
  description:
    'ScholarCal documentation: user guides, API reference, SDK quickstart, and integration setup.',
}

const CATEGORIES = [
  {
    icon: BookOpen,
    title: 'Learn with ScholarCal',
    description: 'Read about Web3, plan your studies and follow illustrated guides to connecting AI agents.',
    href: '/learn',
  },
  {
    icon: BookOpen,
    title: 'User Documentation',
    description: 'Connect calendars, import events, manage your account, and configure settings.',
    href: '/docs#user',
  },
  {
    icon: Code,
    title: 'API Reference',
    description: 'REST API endpoints for events, calendars, scheduling, settings, and mail.',
    href: '/docs/api',
  },
  {
    icon: Bot,
    title: 'For agents & developers',
    description: 'Pair agents over A2A, connect via MCP or build with the REST API.',
    href: '/agents',
  },
  {
    icon: Bot,
    title: 'Agent Skills',
    description: 'Give this to any AI agent that needs to schedule meetings via ScholarCal.',
    href: '/docs/agent-skills',
  },
  {
    icon: Package,
    title: 'SDK',
    description: 'JavaScript/TypeScript, Python, and Agent SDK quickstart guides.',
    href: '/docs/sdk',
  },
  {
    icon: Plug,
    title: 'Integrations',
    description: 'Setup guides for Canvas, Google, Microsoft 365, and iCal feeds.',
    href: '/integrations',
  },
]

export default function DocsHubPage() {
  return (
    <div className="container py-16">
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="text-3xl font-bold sm:text-4xl">Documentation</h1>
        <p className="mt-4 text-muted-foreground">
          Everything you need to get started with ScholarCal — from
          connecting your first calendar to building custom integrations.
        </p>
      </div>

      <div className="mx-auto mt-12 grid max-w-4xl gap-6 sm:grid-cols-2">
        {CATEGORIES.map((cat) => (
          <Link key={cat.href} href={cat.href} className="group">
            <Card className="h-full transition-colors group-hover:border-primary/50">
              <CardHeader>
                <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                  <cat.icon className="h-5 w-5 text-primary" />
                </div>
                <CardTitle className="text-lg">{cat.title}</CardTitle>
                <CardDescription>{cat.description}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>

      {/* Quick-start section */}
      <section id="user" className="mx-auto mt-16 max-w-3xl">
        <h2 className="mb-6 text-2xl font-bold">Getting Started</h2>
        <div className="space-y-4 text-muted-foreground">
          <p>
            <strong className="text-foreground">1. Create an account</strong> —
            Sign in with Google at{' '}
            <Link href="/auth/signin" className="text-primary underline underline-offset-4">
              /auth/signin
            </Link>
            .
          </p>
          <p>
            <strong className="text-foreground">2. Connect a calendar</strong> —
            Go to Settings and link Google Calendar, Microsoft 365, or add your
            Canvas token.
          </p>
          <p>
            <strong className="text-foreground">3. Import events</strong> —
            Click Sync on the dashboard to pull events from your connected
            sources. Or import an .ics file.
          </p>
          <p>
            <strong className="text-foreground">4. Use the AI assistant</strong>{' '}
            — Type a natural language request like &quot;Schedule a study session
            for math tomorrow at 3pm&quot; in the chat panel.
          </p>
          <p>
            <strong className="text-foreground">5. Explore the API</strong> —
            Check the{' '}
            <Link href="/docs/api" className="text-primary underline underline-offset-4">
              API Reference
            </Link>{' '}
            to build custom integrations.
          </p>
        </div>
      </section>

      <section id="commands" className="mx-auto mt-16 max-w-3xl scroll-mt-24">
        <h2 className="mb-6 text-2xl font-bold">Commands</h2>
        <InstallCommands />
      </section>
    </div>
  )
}
