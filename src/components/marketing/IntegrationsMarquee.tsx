'use client'

import Image from 'next/image'

const INTEGRATIONS = [
  {
    name: 'Canvas LMS',
    logo: '/images/integrations/canvas-logo.webp',
    features: ['Assignments & due dates', 'Course calendar events', 'Course filtering', 'Per-user token with RLS'],
  },
  {
    name: 'Google Calendar',
    logo: '/images/integrations/google-calendar-logo.webp',
    features: ['Two-way sync', 'Multi-calendar support', 'Gmail sending', 'Delta sync & token refresh'],
  },
  {
    name: 'Microsoft 365',
    logo: '/images/integrations/outlook-logo.webp',
    features: ['Outlook calendar sync', 'Teams meeting links', 'Outlook mail sending', 'Windows timezone support'],
  },
  {
    name: 'iCal / ICS',
    logo: null,
    features: ['Import .ics files', 'Export feed via token URL', 'Apple Calendar & Thunderbird', 'No auth required for feeds'],
  },
]

// Duplicate items for seamless infinite loop
const ITEMS = [...INTEGRATIONS, ...INTEGRATIONS]

export function IntegrationsMarquee() {
  return (
    <section className="border-y bg-muted/40 py-10 overflow-hidden">
      <h3 className="mb-6 text-center text-sm font-semibold uppercase tracking-wider text-muted-foreground">
        Integrations
      </h3>

      <div className="group relative overflow-hidden">
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-muted/40 to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-muted/40 to-transparent" />

        <div className="flex w-max gap-0 [animation:integrations-scroll_32s_linear_infinite] group-hover:[animation-play-state:paused]">
          {ITEMS.map((item, i) => (
            <div
              key={`${item.name}-${i}`}
              className="mx-4 w-64 flex-shrink-0 rounded-lg border bg-card p-5 shadow-sm transition-shadow hover:shadow-md"
            >
              <div className="flex items-center gap-2">
                {item.logo && (
                  <Image src={item.logo} alt={item.name} width={28} height={28} className="h-7 w-7 object-contain" />
                )}
                <h4 className="text-sm font-semibold">{item.name}</h4>
              </div>
              <ul className="mt-3 space-y-1.5">
                {item.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-xs text-muted-foreground">
                    <span className="mt-0.5 h-1 w-1 flex-shrink-0 rounded-full bg-primary/60" />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <style jsx>{`
        @keyframes integrations-scroll {
          from {
            transform: translateX(0);
          }
          to {
            transform: translateX(-50%);
          }
        }
      `}</style>
    </section>
  )
}
