import React from 'react'
import { Bot, CalendarCheck, Mic } from 'lucide-react'

// Three pillars on home (SEO-005). Every proof point is a live feature; keep
// anything that is only specified or on the roadmap off this list.
export const HOME_PILLARS = [
  {
    icon: CalendarCheck,
    title: 'Plan',
    promise: 'One calendar for classes, deadlines and everything else. Say what you need and it finds the time.',
    proof: ['Canvas, Google and Outlook sync', 'Study plans in plain language', 'Confirms before it writes', 'Undo for seven days'],
  },
  {
    icon: Mic,
    title: 'Remember',
    promise: 'Record the lecture or the meeting. Get the notes, the action items and the flashcards.',
    proof: ['Transcript and summary', 'AI study cards', 'Prep cards before an exam (Pro)'],
  },
  {
    icon: Bot,
    title: 'Delegate',
    promise: 'Hand your calendar to an agent, the built-in one or your own. It can only do what you allow.',
    proof: ['MCP tools and REST API', 'Scoped, revocable keys', 'One-tap approvals', 'Paired agents share free times, nothing else'],
  },
] as const

export function HomePillars() {
  return (
    <section aria-labelledby="home-pillars-heading" className="py-12">
      <div className="container">
        <h2 id="home-pillars-heading" className="sr-only">Plan, remember, delegate</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {HOME_PILLARS.map(({ icon: Icon, title, promise, proof }) => (
            <div key={title} className="marketing-feature-card rounded-2xl border bg-card/80 p-6">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#4F8CFF]/25 bg-[#4F8CFF]/10 text-[#77A7FF]">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="text-xl font-bold tracking-tight">{title}</h3>
              </div>
              <p className="mt-3 text-sm leading-6 text-foreground">{promise}</p>
              <ul className="mt-4 space-y-1.5 text-sm text-muted-foreground">
                {proof.map((item) => (
                  <li key={item} className="flex gap-2">
                    <span aria-hidden="true" className="text-primary">✓</span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
