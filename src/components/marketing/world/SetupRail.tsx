'use client'

import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'

type Step = {
  n: string
  title: string
  body: string
  /** The step's earlier copy (before #130), shown under the current body. */
  more?: string
  shot: string
  alt: string
  /** Optional second screenshot, rendered beside the first as a pair of cards. */
  shot2?: string
  alt2?: string
  accent: string
}

const STEPS: Step[] = [
  {
    n: '01',
    title: 'Connect your calendars',
    body: 'Settings → Integrations for Google, Microsoft, or any CalDAV server, and Calendar Feed to subscribe to a Canvas or Apple feed by URL. OAuth only — ScholarCal never asks for your password, and disconnecting stops its access immediately.',
    shot: '/images/world/steps/step-connect.jpg',
    alt: 'ScholarCal settings showing Google and Microsoft Calendar connected',
    shot2: '/images/world/steps/step-feed.jpg',
    alt2: 'ScholarCal Calendar Feed settings showing a subscribed Canvas feed',
    accent: '#38BDF8',
  },
  {
    n: '02',
    title: 'Pair your agent',
    body: 'In Settings → Agents, invite a contact to pair. Your agents use A2A to trade times without sharing calendars. You confirm the meeting.',
    more: 'Settings → Agents. Create an invite, send it to someone, and your two agents can negotiate meetings on your behalf — without either side seeing the other’s calendar.',
    shot: '/images/world/steps/step-pair.jpg',
    alt: 'ScholarCal agent pairing screen with a decentralized identifier and invite creation',
    accent: '#7C5CFF',
  },
  {
    n: '03',
    title: 'Ask for what you need',
    body: 'Try “Find two hours to study before Friday’s exam.” ScholarCal checks your calendars and suggests times that fit.',
    more: 'Say it in plain language — a week of study blocks, a haircut, a flight. ScholarCal reads your existing schedule, finds the open time, and lays out the whole plan with real times.',
    shot: '/images/world/steps/step-schedule.jpg',
    alt: 'The ScholarCal assistant proposing a multi-item schedule with concrete times',
    accent: '#4F46E5',
  },
  {
    n: '04',
    title: 'Let the agent do the work',
    body: 'Say the word and it writes every event to your calendar at once — no dragging blocks around a grid. It still asks before it writes, so nothing lands without you.',
    shot: '/images/world/steps/step-calendar-wide.jpg',
    alt: 'ScholarCal month view filled with scheduled events',
    accent: '#7C5CFF',
  },
  {
    n: '05',
    title: 'Send the follow-up',
    body: 'Ask it to write any email — a follow-up, an introduction, a reply you have been putting off. Attach a file, then send it or save a draft straight to Gmail or Outlook.',
    shot: '/images/world/steps/step-email.jpg',
    alt: 'An assistant-drafted email with Send via Gmail and Send via Outlook options',
    accent: '#F59E0B',
  },
  {
    n: '06',
    title: 'Record the meeting',
    body: 'Record a lecture or a call and get back the full transcript plus a summary of it — key concepts, recommendations, and action items, with the transcript still there when you need the exact wording.',
    shot: '/images/world/steps/step-meetings.jpg',
    alt: 'A completed ScholarCal meeting showing summary, recommendations and action items',
    accent: '#38BDF8',
  },
  {
    n: '07',
    title: 'Let it run',
    body: 'Your calendar stays in sync across every source you connected, in one view. Keep using Google, Outlook, or Apple — ScholarCal works underneath them.',
    shot: '/images/world/steps/step-run.jpg',
    alt: 'ScholarCal month view showing synced events across sources',
    accent: '#34D399',
  },
]

function ShotCard({
  src,
  alt,
  accent,
  paired,
}: {
  src: string
  alt: string
  accent: string
  paired: boolean
}) {
  return (
    <div
      className="overflow-hidden rounded-xl border shadow-2xl"
      style={{
        borderColor: `color-mix(in srgb, ${accent} 28%, transparent)`,
        boxShadow: `0 24px 70px -28px ${accent}66`,
      }}
    >
      <Image
        src={src}
        alt={alt}
        width={1500}
        height={840}
        className="h-auto w-full"
        // Paired cards occupy half a column on large screens, so they only ever
        // need a quarter of the viewport width.
        sizes={paired ? '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw' : '(max-width: 1024px) 100vw, 50vw'}
      />
    </div>
  )
}

function StepRow({ step, index }: { step: Step; index: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true)
      return
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setSeen(true)
          io.disconnect()
        }
      },
      { rootMargin: '-12% 0px -12% 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  const flip = index % 2 === 1

  return (
    <div
      ref={ref}
      className={[
        'grid items-center gap-8 lg:grid-cols-2 lg:gap-16',
        'transition-all duration-700 ease-out',
        seen ? 'translate-y-0 opacity-100' : 'translate-y-8 opacity-0',
      ].join(' ')}
    >
      <div className={flip ? 'lg:order-2' : ''}>
        <span
          className="font-mono text-sm font-semibold tracking-[0.2em]"
          style={{ color: step.accent }}
        >
          {step.n}
        </span>
        <h3 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">{step.title}</h3>
        <p className="mt-4 max-w-lg text-base leading-relaxed text-muted-foreground">
          {step.body}
        </p>
        {step.more && (
          <p className="mt-3 max-w-lg text-base leading-relaxed text-muted-foreground">
            {step.more}
          </p>
        )}
      </div>

      <div className={flip ? 'lg:order-1' : ''}>
        {/* A step can carry a second screenshot (e.g. Integrations + Calendar
            Feed), shown as a pair of cards. Falls back to a single full-width
            card when shot2 is absent, so a not-yet-captured screenshot degrades
            instead of rendering a broken image. */}
        <div className={step.shot2 ? 'grid gap-4 sm:grid-cols-2' : ''}>
          <ShotCard src={step.shot} alt={step.alt} accent={step.accent} paired={!!step.shot2} />
          {step.shot2 && (
            <ShotCard
              src={step.shot2}
              alt={step.alt2 ?? step.alt}
              accent={step.accent}
              paired
            />
          )}
        </div>
      </div>
    </div>
  )
}

export function SetupRail() {
  return (
    <section id="setup" className="relative border-t py-24">
      <div className="container">
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Getting started
          </span>
          <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
            From sign-up to a calendar that runs itself
          </h2>
          <p className="mt-4 text-muted-foreground">
            Connecting takes about five minutes. After that, you ask in plain language and the agent does the scheduling.
          </p>
        </div>

        <div className="mt-20 space-y-24">
          {STEPS.map((s, i) => (
            <StepRow key={s.n} step={s} index={i} />
          ))}
        </div>
      </div>
    </section>
  )
}
