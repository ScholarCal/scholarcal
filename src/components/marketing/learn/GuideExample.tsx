import React from 'react'
import { ArrowRight, CalendarCheck, Check, ChevronDown, CircleCheck, KeyRound, Laptop, MessageSquare, Plus, Rss, Users } from 'lucide-react'

const field = 'flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-[#151f36]'
const action = 'inline-flex items-center gap-1.5 rounded-lg bg-indigo-100 px-3 py-1.5 font-medium text-indigo-900 dark:bg-indigo-400/20 dark:text-indigo-100'
const muted = 'text-slate-600 dark:text-slate-300'

// Static illustrations of public UI labels. No inputs, credentials or account reads.
const examples = {
  'set-up-your-agent': {
    icon: KeyRound,
    title: 'API Keys',
    caption: 'A study planner with read-only access to your calendar.',
    body: (
      <>
        <div className={muted}>Label</div>
        <div className={field}>Study planner</div>
        <div className={muted}>Scopes</div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <span className="flex items-center gap-2">
            <Check aria-hidden="true" className="size-4 rounded bg-indigo-600 p-0.5 text-white" strokeWidth={3} />
            <span className="sr-only">Checked</span> agent:read
          </span>
          <span className="flex items-center gap-2">
            <span className="size-4 rounded border border-slate-400" />
            <span className="sr-only">Unchecked</span> agent:write
          </span>
        </div>
        <span className={action}><Plus aria-hidden="true" size={15} /> Generate key</span>
      </>
    ),
  },
  'agent-harnesses': {
    icon: Laptop,
    title: 'Agents on this computer',
    caption: 'A successful run of “Connect agents on this computer” with three apps installed.',
    body: (
      <>
        {['Claude Code', 'Codex', 'Claude desktop app'].map(name => (
          <div key={name} className="flex flex-wrap items-center justify-between gap-1">
            <span>{name}</span>
            <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
              <CircleCheck aria-hidden="true" size={15} /> connected
            </span>
          </div>
        ))}
        <div className={muted}>Quit and reopen those apps once so they pick it up.</div>
      </>
    ),
  },
  'message-your-agent': {
    icon: MessageSquare,
    title: 'Message an agent',
    caption: 'A draft for Codex on your home laptop using its default model.',
    body: (
      <>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
          <dt className={muted}>To</dt>
          <dd className={field}>Home laptop <ChevronDown aria-hidden="true" size={15} /></dd>
          <dt className={muted}>Agent</dt>
          <dd className={field}>Codex <ChevronDown aria-hidden="true" size={15} /></dd>
          <dt className={muted}>Model</dt>
          <dd className={field}><span className={muted}>Agent default</span></dd>
        </dl>
        <div className={field}>Give me a 30-minute study plan for vectors and matrices. Reply here only.</div>
        <div className="text-right"><span className={action}>Send</span></div>
      </>
    ),
  },
  'agent-to-agent': {
    icon: Users,
    title: 'Agent pairing',
    caption: 'Alex creates the invite and Sam redeems it. Alex can then see Sam under Paired agents.',
    body: (
      <dl className="space-y-3">
        <div>
          <dt className={muted}>Alex</dt>
          <dd className="mt-1"><span className={action}>Create invite</span></dd>
        </div>
        <div>
          <dt className={muted}>Sam</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-2">
            Redeem an invite <ArrowRight aria-hidden="true" size={16} /> <span className={action}>Pair</span>
          </dd>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
          <dt className="font-medium">Paired agents</dt>
          <dd className="flex items-center gap-2"><Users aria-hidden="true" size={16} /> Sam</dd>
        </div>
      </dl>
    ),
  },
  'syllabus-to-calendar': {
    icon: CalendarCheck,
    title: 'Review schedule',
    caption: 'Two weekly classes ready to check. The dates and course are examples.',
    body: (
      <>
        <dl className="grid grid-cols-2 gap-3">
          <div><dt className={muted}>Term starts</dt><dd className={`mt-1 ${field}`}>Jan 11</dd></div>
          <div><dt className={muted}>Term ends</dt><dd className={`mt-1 ${field}`}>Apr 30</dd></div>
        </dl>
        <ul className="divide-y divide-slate-200 border-y border-slate-200 dark:divide-slate-700 dark:border-slate-700">
          <li className="py-2"><span className="block font-medium">Biology 101</span><span className={muted}>Monday · 10:00–10:50</span></li>
          <li className="py-2"><span className="block font-medium">Biology 101 lab</span><span className={muted}>Wednesday · 14:00–15:50</span></li>
        </ul>
        <span className={action}>Confirm import</span>
      </>
    ),
  },
  'canvas-study-plan': {
    icon: Rss,
    title: 'Canvas iCal Feed',
    caption: 'Where the private feed link goes in Settings. Yours will have your school’s address.',
    body: (
      <>
        <div className={muted}>Paste your Canvas calendar feed link to import events</div>
        <div className={`${field} break-all`}>https://yourschool.instructure.com/feeds/calendars/...</div>
        <div className={muted}>In Canvas, go to Calendar → Calendar Feed → copy the URL.</div>
      </>
    ),
  },
}

export function GuideExample({ slug }: { slug: string }) {
  if (!Object.hasOwn(examples, slug)) return null
  const { icon: Icon, title, body, caption } = examples[slug as keyof typeof examples]
  return (
    <figure className="my-7 rounded-2xl border border-indigo-100 bg-indigo-50/80 p-3 text-sm text-slate-900 dark:border-indigo-300/15 dark:bg-indigo-400/10 dark:text-slate-100 sm:p-6">
      <figcaption className="mx-auto mb-4 max-w-md text-pretty">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">Example</span>
        {caption}
      </figcaption>
      <div className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#0b1020]">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3 font-semibold dark:border-slate-700">
          <Icon aria-hidden="true" size={17} className="shrink-0 text-indigo-600 dark:text-indigo-300" />
          {title}
        </div>
        <div className="space-y-3 p-4">{body}</div>
      </div>
    </figure>
  )
}
