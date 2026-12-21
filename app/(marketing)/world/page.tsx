import type { Metadata } from 'next'
import Link from 'next/link'
import { Building2, GitFork, ShieldCheck } from 'lucide-react'
import { ScrollWorld } from '@/components/marketing/world/ScrollWorld'
import { SetupRail } from '@/components/marketing/world/SetupRail'
import { BringYourAgent } from '@/components/marketing/world/BringYourAgent'
import { WORLD_SECTIONS } from '@/components/marketing/world/worldConfig'
import { Button } from '@/components/ui/button'

export const metadata: Metadata = {
  alternates: { canonical: '/world' },
  title: 'The ScholarCal World — Fly Through an Agent-Run Calendar',
  description:
    'The calendar you and your AI agent both use. Scroll through the world of ScholarCal: how paired AI agents negotiate your meetings without either side seeing the other’s calendar, how to set it up, and how to connect your own agent.',
}

const ENTERPRISE_POINTS = [
  {
    icon: GitFork,
    title: 'Forked and tuned to you',
    body: 'We branch ScholarCal into a private version shaped around your workflows, your terminology, and your systems of record.',
  },
  {
    icon: ShieldCheck,
    title: 'Your data boundary',
    body: 'The agent-to-agent layer is built so scheduling happens without exposing calendar contents — inside your org and across it.',
  },
  {
    icon: Building2,
    title: 'Priced separately',
    body: 'Business agreements sit apart from individual plans. We scope on a call rather than pointing you at a pricing table.',
  },
]

export default function WorldPage() {
  return (
    <>
      {/*
        The scroll engine builds its scenes in the browser, so none of the
        narrative would otherwise reach the HTML. Mirror it here for crawlers,
        screen readers, and no-JS visitors — visually hidden, not display:none,
        so assistive tech still reads it.
      */}
      <div className="sr-only">
        <h1>The ScholarCal World</h1>
        {WORLD_SECTIONS.map((s) => (
          <section key={s.id}>
            <h2>{s.title}</h2>
            <p>{s.eyebrow}</p>
            <p>{s.body}</p>
            {s.more ? <><h3>{s.more.title}</h3><p>{s.more.body}</p></> : null}
            {s.tags?.length ? <p>{s.tags.join(', ')}</p> : null}
          </section>
        ))}
      </div>

      {/* The scroll-scrubbed camera flight */}
      <ScrollWorld />

      {/* Four-step setup, using real product screenshots */}
      <SetupRail />

      {/* The world's whole argument is that agents schedule for you, which
          immediately raises "can I use mine?" — answer it here rather than
          leaving /scholarcal reachable only by knowing the URL. */}
      <BringYourAgent />

      {/* Enterprise — separate from individual pricing */}
      <section id="enterprise" className="relative border-t bg-background py-24">
        <div className="container">
          <div className="mx-auto max-w-2xl text-center">
            <span className="text-sm font-semibold uppercase tracking-[0.16em] text-[#7C5CFF]">
              For teams and companies
            </span>
            <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
              Your own agent, not a seat on ours.
            </h2>
            <p className="mt-4 text-muted-foreground">
              ScholarCal is also a backend for agent-to-agent communication. For businesses we
              fork it into a personalized, branded scheduling agent tuned to how your team
              actually works.
            </p>
          </div>

          <div className="mx-auto mt-14 grid max-w-5xl gap-8 sm:grid-cols-3">
            {ENTERPRISE_POINTS.map(({ icon: Icon, title, body }) => (
              <div key={title} className="rounded-xl border bg-card/50 p-6">
                <Icon className="h-6 w-6 text-[#7C5CFF]" />
                <h3 className="mt-4 font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </div>
            ))}
          </div>

          <div className="mt-14 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button asChild size="lg">
              <Link href="/enterprise">Book a call</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/auth/signin">Start free instead</Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  )
}
