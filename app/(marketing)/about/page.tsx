import type { Metadata } from 'next'
import Image from 'next/image'
import { Hero } from '@/components/marketing/Hero'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { ContactForm } from '@/components/marketing/ContactForm'

export const metadata: Metadata = {
  alternates: { canonical: '/about' },
  title: 'About — ScholarCal',
  description:
    'Learn about ScholarCal\'s mission to turn fragmented schedules into one trusted planning system.',
}

export default function AboutPage() {
  return (
    <>
      <Hero
        title="Our mission"
        subtitle="Turn fragmented schedules into one trusted planning system, so students, teams, and families can move from chaos to clear, actionable time plans with confidence."
        primaryCTA={{ label: 'Get Started Free', href: '/auth/signin' }}
      />

      {/* Company story */}
      <section className="container max-w-3xl py-16">
        <h2 className="mb-6 text-2xl font-bold">The Story</h2>
        <div className="space-y-4 text-muted-foreground">
          <p>
            ScholarCal started with a simple frustration: students juggle
            Canvas assignments, Google Calendar events, Microsoft Teams
            meetings, and personal plans across four different apps — and
            still miss deadlines.
          </p>
          <p>
            We built ScholarCal to solve that. One unified view of every
            event source, an AI assistant that understands your schedule, and
            sync that just works. No more switching tabs. No more missed
            commitments.
          </p>
          <p>
            Today, ScholarCal supports students, teams, and families with
            integrations for Canvas LMS, Google Calendar, Microsoft 365, and
            iCal feeds — plus a full API for developers building on top of
            calendar data.
          </p>
        </div>
      </section>

      {/* Team */}
      <section className="border-y bg-muted/40 py-16">
        <div className="container">
          <h2 className="mb-8 text-center text-2xl font-bold">The Team</h2>
          <div className="mx-auto max-w-sm">
            <Card>
              <CardHeader className="text-center">
                <div className="mx-auto mb-3 h-24 w-24 overflow-hidden rounded-full">
                  <Image
                    src="/images/ethan-founder.png"
                    alt="Ethan — Founder"
                    width={96}
                    height={96}
                    className="h-full w-full object-cover"
                  />
                </div>
                <CardTitle className="text-base">Ethan</CardTitle>
                <CardDescription>Founder &amp; Lead Engineer</CardDescription>
                <div className="mt-3 flex items-center justify-center gap-4 text-sm">
                  <a
                    href="https://github.com/ethanrxla"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline underline-offset-4"
                  >
                    GitHub
                  </a>
                  <a
                    href="https://www.linkedin.com/in/ethan-risden-967293232"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline underline-offset-4"
                  >
                    LinkedIn
                  </a>
                </div>
              </CardHeader>
            </Card>
          </div>
        </div>
      </section>

      {/* Join the team */}
      <section className="container max-w-3xl py-16 text-center">
        <h2 className="mb-4 text-2xl font-bold">Want to build this with us?</h2>
        <p className="text-muted-foreground">
          ScholarCal is small and early, which means the work is real and the surface area is
          wide — agents and scheduling, integrations, mobile, design. If that sounds like your
          kind of problem, tell us what you&apos;d want to work on and what you&apos;ve built.
        </p>
        <p className="mt-6">
          <a
            href="mailto:hello@scholarcal.com?subject=Joining%20ScholarCal"
            className="text-primary underline underline-offset-4"
          >
            hello@scholarcal.com
          </a>
        </p>
      </section>

      {/* Contact */}
      <section className="container max-w-3xl pb-16 text-center">
        <h2 className="mb-4 text-2xl font-bold">Get in Touch</h2>
        <p className="text-muted-foreground">
          For press inquiries, partnerships, or general questions, reach out
          at{' '}
          <a
            href="mailto:hello@scholarcal.com"
            className="text-primary underline underline-offset-4"
          >
            hello@scholarcal.com
          </a>
        </p>
        <div className="mx-auto mt-10 max-w-xl text-left">
          <ContactForm source="contact" />
        </div>
      </section>
    </>
  )
}
