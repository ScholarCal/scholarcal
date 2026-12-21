import type { Metadata } from 'next'
import Link from 'next/link'
import { Bot, Braces, CalendarCheck, ExternalLink, KeyRound } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { AgentSkillPrompt } from '@/components/marketing/AgentSkillPrompt'

export const metadata: Metadata = {
  alternates: { canonical: '/scholarcal' },
  title: 'ScholarCal for AI agents',
  description: 'Connect Codex, Claude, ChatGPT, or another agent to your private ScholarCal planning context.',
}

export default function ScholarCalAgentPage() {
  return (
    <div className="container py-16">
      <div className="mx-auto max-w-3xl text-center">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
          <Bot className="h-7 w-7 text-primary" />
        </div>
        <h1 className="text-3xl font-bold sm:text-5xl">Send your AI agent to ScholarCal</h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-muted-foreground">
          Give Codex, Claude, ChatGPT, or another compatible agent a private,
          revocable way to find open time and schedule through ScholarCal.
        </p>
      </div>

      <section className="mx-auto mt-12 max-w-3xl">
        <Card>
          <CardHeader>
            <CardTitle>1. Copy this into your agent</CardTitle>
            <CardDescription>
              Paste it into a new chat. The agent will read the public skill and tell you when it is ready for access.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AgentSkillPrompt />
            <Link className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-primary underline underline-offset-4" href="/skill.md">
              Read the skill document <ExternalLink className="h-4 w-4" />
            </Link>
          </CardContent>
        </Card>

        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <KeyRound className="mb-2 h-5 w-5 text-primary" />
              <CardTitle className="text-lg">2. Create a key when asked</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              <p>Create a key in Settings → API Keys only when your agent is ready. Use <code>agent:read</code> for planning context and add <code>agent:write</code> only when the agent may change your calendar.</p>
              <Link className="font-medium text-primary underline underline-offset-4" href="/settings?tab=api-keys">Open API Keys</Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <Braces className="mb-2 h-5 w-5 text-primary" />
              <CardTitle className="text-lg">3. Connect tools</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              <p>Remote MCP clients connect to <code>https://scholarcal.com/api/mcp</code> with the key as a bearer token.</p>
              <Link className="font-medium text-primary underline underline-offset-4" href="/openapi.yaml">OpenAPI contract</Link>
            </CardContent>
          </Card>
        </div>

        <Card className="mt-6">
          <CardHeader>
            <CalendarCheck className="mb-2 h-5 w-5 text-primary" />
            <CardTitle>What the agent can do</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm text-muted-foreground sm:grid-cols-2">
            <p>Find conflict-free windows when you do not know what time to choose.</p>
            <p>Prioritize work due tonight and schedule preparation before trips.</p>
            <p>Represent vacations and trips as inclusive multi-day calendar events.</p>
            <p>Execute compound requests with receipts and a seven-day workflow undo.</p>
          </CardContent>
        </Card>
      </section>
    </div>
  )
}
