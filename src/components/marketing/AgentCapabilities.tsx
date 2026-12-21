import React from 'react'
import { MessagesSquare, MonitorCheck } from 'lucide-react'

// Shared by home (via BringYourAgent), /product, /world and /agents, so it lists
// live capabilities only. Contracts are a roadmap line on /agents alone (SEO-006).
export function AgentCapabilities() {
  return (
    <div className="grid gap-5 text-left sm:grid-cols-2">
      <div>
        <MessagesSquare className="h-5 w-5 text-primary" aria-hidden />
        <h3 className="mt-3 font-semibold">Find a time with A2A</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Pair with a contact. Your agents propose times and counteroffers, sharing availability
          decisions without exposing either calendar. You confirm the meeting.
        </p>
      </div>
      <div>
        <MonitorCheck className="h-5 w-5 text-primary" aria-hidden />
        <h3 className="mt-3 font-semibold">Delegate to your devices</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Ask Codex or Claude Code on your own verified computer to run tests or review a patch.
          The agent reports back in ScholarCal.
        </p>
      </div>
    </div>
  )
}

export function AgentResources() {
  return (
    <nav aria-label="For agents and developers" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm">
      <span className="font-medium">For agents &amp; developers</span>
      <span>MCP <code className="break-all text-xs">https://scholarcal.com/api/mcp</code></span>
      {[
        ['REST OpenAPI', '/openapi.yaml'],
        ['skill.md', '/skill.md'],
        ['A2A agent card', '/.well-known/agent-card.json'],
      ].map(([label, path]) => (
        <a key={path} className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
          href={`https://scholarcal.com${path}`}>{label}</a>
      ))}
    </nav>
  )
}

/** The one roadmap line about contracts. Render it on /agents only (SEO-006). */
export const AGENT_ROADMAP_LINE =
  'On the roadmap, not available yet: task contracts, signed agreements your agent can send to a contact’s agent to accept, modify or decline.'

export function AgentRoadmap() {
  return <p className="text-center text-sm text-muted-foreground">{AGENT_ROADMAP_LINE}</p>
}
