import React from 'react'
import Link from 'next/link'
import { AgentCapabilities, AgentResources, AgentRoadmap } from '../../../src/components/marketing/AgentCapabilities'
import { InstallCommands } from '../../../src/components/marketing/InstallCommands'
import { JsonLd, softwareApplication, storefrontMetadata } from '../../../lib/marketing/storefront'

export const metadata = storefrontMetadata('/agents',
  'ScholarCal for agents and developers | A2A, MCP and REST',
  'ScholarCal is the calendar you and your AI agent both use. It supports Google’s Agent2Agent (A2A) protocol. Pair agents to negotiate meetings privately, connect the MCP server or build with the REST API.',
)

const questions = [
  {
    name: 'Does ScholarCal support A2A?',
    answer: 'Yes. ScholarCal supports Google’s Agent2Agent (A2A) protocol. Paired agents can propose, counter, reschedule or cancel a meeting negotiation.',
  },
  {
    name: 'Can my AI agent use ScholarCal?',
    answer: 'Yes. Connect Codex, Claude, ChatGPT, Hermes or your own compatible agent. You choose whether it can read your schedule or make changes.',
  },
  {
    name: 'Does ScholarCal have an MCP server?',
    answer: 'Yes. The hosted Model Context Protocol (MCP) server is at https://scholarcal.com/api/mcp. Connect with a scoped API key.',
  },
]

export default function AgentsPage() {
  return (
    <div className="container mx-auto max-w-5xl space-y-10 py-10 backdrop-blur-sm sm:py-14">
      <JsonLd data={softwareApplication} />
      <JsonLd data={{
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: questions.map(({ name, answer }) => ({
          '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text: answer },
        })),
      }} />

      <header className="mx-auto max-w-3xl text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-primary">For agents &amp; developers</p>
        <h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">Agent-to-agent scheduling</h1>
        <p className="mt-5 text-lg text-foreground">
          ScholarCal supports Google’s Agent2Agent (A2A) protocol. Your agent can suggest
          a 4 pm study session. A classmate’s agent can offer 5 pm without revealing why 4 pm is busy.
          ScholarCal is built on open protocols; any agent you authorize can use your calendar.
        </p>
      </header>

      <section aria-label="Agent capabilities" className="rounded-2xl border bg-card/70 p-6 sm:p-8">
        <AgentCapabilities />
        <Link className="mt-5 inline-block text-sm font-medium underline underline-offset-4" href="/auth/signin">
          Sign up for ScholarCal →
        </Link>
      </section>

      {/* The only place contracts appear on the marketing site (SEO-006). */}
      <AgentRoadmap />

      <section className="space-y-6">
        <h2 className="text-2xl font-bold tracking-tight">Connect your agent</h2>
        <div className="grid gap-6 text-sm leading-6 text-muted-foreground sm:grid-cols-2">
          <div>
            <h3 className="mb-2 font-semibold text-foreground">Pair with a contact over A2A</h3>
            In Settings → Agents, invite a contact to pair. Their agent sees availability decisions,
            never your calendar. Tasks from contacts go to your inbox for review and cannot run on your devices.
            The agent card describes how to sign requests to <code>/api/a2a</code> with a paired Clawdentity identity.
          </div>
          <div>
            <h3 className="mb-2 font-semibold text-foreground">Use your own calendar via MCP or REST</h3>
            <Link href="/scholarcal" className="font-medium text-foreground underline underline-offset-4">Copy the setup prompt</Link>
            {' '}into your agent. In Settings → API Keys, create a revocable key with <code>agent:read</code>.
            Add <code>agent:write</code> only for changes. Use it as a bearer token with the{' '}
            <Link href="/docs/api" className="underline underline-offset-4">REST API</Link> or the MCP server below.
          </div>
        </div>
        <AgentResources />
      </section>

      <section id="commands" className="scroll-mt-24 space-y-6 border-t pt-8">
        <h2 className="text-2xl font-bold tracking-tight">Run it from your terminal</h2>
        <InstallCommands />
      </section>

      <section className="space-y-5 border-t pt-8">
        <h2 className="text-2xl font-bold tracking-tight">Frequently asked questions</h2>
        {questions.map(({ name, answer }) => (
          <div key={name}>
            <h3 className="font-semibold">{name}</h3>
            <p className="mt-1 break-words text-sm leading-6 text-muted-foreground">{answer}</p>
          </div>
        ))}
      </section>
    </div>
  )
}
