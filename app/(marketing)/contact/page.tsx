'use client'

import { useState } from 'react'
import { Mail, Shield, HeadphonesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { ContactForm } from '@/components/marketing/ContactForm'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'

const CONTACT_CARDS = [
  { icon: Mail, title: 'Sales', subject: 'Sales Inquiry', description: 'Pricing, plans, and enterprise inquiries.' },
  { icon: HeadphonesIcon, title: 'Support', subject: 'Support Request', description: 'Help with your account or integrations.' },
  { icon: Shield, title: 'Security', subject: 'Security Report', description: 'Vulnerability reports and security questions.' },
]

const CONTACT_EMAIL = 'hello@scholarcal.com'

export default function ContactPage() {
  const [submitted, setSubmitted] = useState(false)

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const name = (form.elements.namedItem('name') as HTMLInputElement).value
    const email = (form.elements.namedItem('email') as HTMLInputElement).value
    const message = (form.elements.namedItem('message') as HTMLTextAreaElement).value
    const subject = encodeURIComponent('Contact Form Message')
    const body = encodeURIComponent(`From: ${name} (${email})\n\n${message}`)
    window.location.href = `mailto:${CONTACT_EMAIL}?subject=${subject}&body=${body}`
    setSubmitted(true)
  }

  return (
    <div className="container py-16">
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="text-3xl font-bold sm:text-4xl">Contact Us</h1>
        <p className="mt-4 text-muted-foreground">
          Have a question or want to learn more? Reach out and we&apos;ll get back to
          you within one business day.
        </p>
      </div>

      <div className="mx-auto mt-12 grid max-w-4xl gap-8 md:grid-cols-2">
        {/* Contact form */}
        <Card>
          <CardHeader>
            <CardTitle>Send a Message</CardTitle>
            <CardDescription>We&apos;ll respond to your inquiry promptly.</CardDescription>
          </CardHeader>
          <CardContent>
            {/* Previously this only opened the visitor's mail client via mailto:,
                which silently does nothing for anyone on webmail. It now posts to
                /api/contact, which stores the enquiry before attempting to notify. */}
            <ContactForm source="contact" />
          </CardContent>
        </Card>

        {/* Contact cards */}
        <div className="space-y-4">
          {CONTACT_CARDS.map((card) => (
            <Card key={card.title}>
              <CardHeader className="flex flex-row items-start gap-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                  <card.icon className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-base">{card.title}</CardTitle>
                  <CardDescription className="mt-1">{card.description}</CardDescription>
                  <a
                    href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(card.subject)}`}
                    className="mt-2 inline-block text-sm text-primary underline underline-offset-4"
                  >
                    {CONTACT_EMAIL}
                  </a>
                </div>
              </CardHeader>
            </Card>
          ))}
        </div>
      </div>
    </div>
  )
}
