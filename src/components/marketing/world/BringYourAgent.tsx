import Link from 'next/link'
import { Bot, KeyRound, Plug } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AgentSkillPrompt } from '@/components/marketing/AgentSkillPrompt'
import { AgentCapabilities, AgentResources } from '../AgentCapabilities'

// Restored from before #130 and shown beside the A2A copy (owner: never remove copy).
const POINTS = [
  {
    icon: Plug,
    title: 'MCP or REST',
    body: 'A hosted MCP server at /api/mcp, plus a documented REST API and OpenAPI spec.',
  },
  {
    icon: KeyRound,
    title: 'Scoped, revocable keys',
    body: 'Issue a key with read-only or write access, and revoke it from Settings at any time.',
  },
  {
    icon: Bot,
    title: 'Any compatible agent',
    body: 'Claude, ChatGPT, Codex, OpenClaw, or your own. It runs on the subscription you already pay for — no OpenAI or Anthropic key needed.',
  },
]

export function BringYourAgent() {
  return (
    <section id="bring-your-agent" className="relative border-t bg-background py-14">
      <div className="container mx-auto max-w-5xl space-y-8">
        <div className="mx-auto max-w-2xl text-center">
          <Link href="/agents" className="text-sm font-semibold uppercase tracking-[0.14em] text-primary hover:underline">
            Agent2Agent (A2A) →
          </Link>
          <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
            Let your agents find a time.
          </h2>
          <p className="mt-3 text-muted-foreground">
            Connect Codex, Claude, ChatGPT, Hermes or your own agent through MCP or REST.
            ScholarCal is built on open protocols; any agent you authorize can use your calendar.
          </p>
        </div>
        <AgentCapabilities />
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-sm font-semibold uppercase tracking-[0.16em] text-[#38BDF8]">
            Already have an agent?
          </span>
          <h3 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">
            Bring your own.
          </h3>
          <p className="mt-3 text-muted-foreground">
            ScholarCal is a backend for agent communication, not a walled garden. Give any
            agent you already use a private, revocable way to plan and schedule on your behalf.
          </p>
        </div>
        <div className="mx-auto max-w-3xl">
          <AgentSkillPrompt />
          <div className="mt-4 grid gap-2 text-center text-xs text-muted-foreground sm:grid-cols-3">
            <p><strong className="text-foreground">1. Copy</strong> the setup prompt.</p>
            <p><strong className="text-foreground">2. Paste</strong> it into your agent.</p>
            <p><strong className="text-foreground">3. Approve</strong> only the access it needs.</p>
          </div>
          <div className="mt-8 grid gap-6 sm:grid-cols-3">
            {POINTS.map(({ icon: Icon, title, body }) => (
              <div key={title}>
                <Icon className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
                <h4 className="mt-3 text-sm font-semibold">{title}</h4>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </div>
            ))}
          </div>
        </div>
        <AgentResources />
        <div className="flex flex-wrap justify-center gap-3">
          <Button asChild>
            <Link href="/scholarcal">Set up your agent</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/docs/agent-skills">Read the skill docs</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/agents">Explore A2A</Link>
          </Button>
        </div>
      </div>
    </section>
  )
}
