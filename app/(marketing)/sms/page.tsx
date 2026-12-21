import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalPageLayout } from '@/components/marketing/LegalPageLayout'

/**
 * Public SMS opt-in disclosure (the "Call to Action" page).
 *
 * This page exists so the messaging program can be verified without an account.
 * ScholarCal's opt-in lives in Settings, behind a login, which meant a carrier
 * reviewer could not see it — the A2P campaign was rejected under error 30909
 * (MESSAGE_FLOW) for exactly that reason.
 *
 * Everything here MUST keep matching src/components/settings/SmsPhoneSettings.tsx
 * word for word. A reviewer compares the two, and a description of a flow that
 * does not exist is worse than no description at all.
 */
export const metadata: Metadata = {
  title: 'SMS Reminders — Opt-In and Terms — ScholarCal',
  description:
    'How ScholarCal SMS calendar reminders work: how to opt in, message frequency, opt-out instructions, and support contact.',
}

/**
 * A non-functional depiction of the in-product opt-in form.
 *
 * A carrier reviewer cannot sign in, so the flow described above was being
 * assessed from prose alone — and twice it did not land. This gives them the
 * screen to look at.
 *
 * It is a depiction and must never stop reading as one. Nothing here submits,
 * stores, or transmits anything: the controls are inert, every one of them is
 * disabled, and the block is captioned above and labelled again inside. A mock
 * that looked like a working form would be worse than no mock at all — someone
 * would type a real phone number into it.
 */
function OptInFormIllustration() {
  return (
    <figure
      className="my-6 rounded-lg border border-dashed p-4"
      aria-label="Illustration of the ScholarCal SMS opt-in form"
    >
      <figcaption className="mb-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Illustration — not a working form
      </figcaption>

      <div className="space-y-3 rounded-md border bg-background p-4" aria-hidden="true">
        <p className="text-sm font-semibold">SMS reminders</p>

        <div className="space-y-1.5">
          <p className="text-sm font-medium">Mobile phone number</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex h-9 flex-1 items-center rounded-md border bg-muted/40 px-3 text-sm text-muted-foreground">
              +1 650 719 4643
            </div>
            <div className="flex h-9 cursor-not-allowed items-center justify-center rounded-md bg-primary/40 px-4 text-sm font-medium text-primary-foreground">
              Send code
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            US and Canadian numbers may be entered normally. Other numbers must
            begin with their country code.
          </p>
        </div>

        <div className="flex items-start gap-2 rounded-md border bg-muted/30 p-3">
          <span className="mt-0.5 inline-block h-4 w-4 shrink-0 rounded-sm border border-primary/60 bg-background" />
          <p className="text-xs leading-relaxed">
            I agree to receive recurring automated SMS calendar reminders from
            ScholarCal at this number. Message frequency varies. Message and data
            rates may apply. Reply HELP for help or STOP to unsubscribe. See our{' '}
            <span className="underline underline-offset-2">Terms</span> and{' '}
            <span className="underline underline-offset-2">Privacy Policy</span>.
          </p>
        </div>
      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        The checkbox is unchecked by default and &ldquo;Send code&rdquo; cannot be
        pressed until it is checked, so no message is ever requested without
        consent. The live form is at Settings → Notifications after signing in.
      </p>
    </figure>
  )
}

export default function SmsProgramPage() {
  return (
    <LegalPageLayout title="SMS Reminders" lastUpdated="August 6, 2026">
      <p>
        ScholarCal is a calendar and scheduling application. This page describes
        ScholarCal&apos;s SMS reminder program, including how you consent to receive
        messages, what those messages contain, and how to stop them at any time.
      </p>

      <h2>Program name</h2>
      <p>ScholarCal Calendar Reminders</p>

      <h2>Who sends the messages</h2>
      <p>
        Messages are sent by ScholarCal to the mobile number a registered
        ScholarCal user verifies on their own account. ScholarCal does not send
        messages to numbers that have not completed the verification described
        below, and does not send marketing or promotional messages.
      </p>

      <h2>How to opt in</h2>
      <p>
        SMS reminders are off by default. Opting in requires a ScholarCal account
        and takes place inside the product, in four steps:
      </p>
      <ol>
        <li>
          Sign in to ScholarCal at{' '}
          <Link href="/">scholarcal.com</Link> and open{' '}
          <strong>Settings → Notifications</strong>.
        </li>
        <li>
          In the <strong>SMS reminders</strong> section, enter your mobile phone
          number.
        </li>
        <li>
          Check the consent box. Its wording is reproduced exactly below. The
          &ldquo;Send code&rdquo; button stays disabled until the box is checked,
          so no message can be requested without consent.
        </li>
        <li>
          ScholarCal sends a six-digit verification code by SMS to that number.
          Enter the code to confirm the number belongs to you and finish opting
          in. The code expires after 10 minutes.
        </li>
      </ol>

      <h2>Consent language shown at opt-in</h2>
      <blockquote>
        I agree to receive recurring automated SMS calendar reminders from
        ScholarCal at this number. Message frequency varies. Message and data
        rates may apply. Reply HELP for help or STOP to unsubscribe. See our
        Terms and Privacy Policy.
      </blockquote>

      <h2>What the opt-in screen looks like</h2>
      <p>
        The real form is in <strong>Settings → Notifications</strong> and requires
        a signed-in account, so the illustration below reproduces it for review
        purposes. It shows the screen in its initial state: the consent box
        unchecked, and &ldquo;Send code&rdquo; disabled until it is checked.
      </p>
      <OptInFormIllustration />

      <h2>Message frequency</h2>
      <p>
        Message frequency varies. Messages are triggered by your own calendar:
        you receive a reminder only when an event, assignment, or deadline you
        created or subscribed to is approaching, according to the reminder times
        you set. If you have nothing scheduled, you receive nothing.
      </p>

      <h2>Cost</h2>
      <p>
        ScholarCal does not charge for SMS reminders. Message and data rates may
        apply from your mobile carrier.
      </p>

      <h2>How to opt out</h2>
      <p>
        Reply <strong>STOP</strong> to any message to unsubscribe. You will
        receive one confirmation message and no further messages after that. You
        may also remove or disable your number at any time in{' '}
        <strong>Settings → Notifications</strong>.
      </p>
      <p>
        Reply <strong>START</strong> to resubscribe after opting out.
      </p>

      <h2>How to get help</h2>
      <p>
        Reply <strong>HELP</strong> to any message for support information, or
        email{' '}
        <a href="mailto:hello@scholarcal.com">hello@scholarcal.com</a>.
      </p>

      <h2>Sample messages</h2>
      <ul>
        <li>
          ScholarCal: Reminder — your Biology Lab Report for BSC1010 is due
          tonight at 11:59 PM. View details: scholarcal.com/e/xxxxx. Reply STOP
          to opt out.
        </li>
        <li>
          ScholarCal: Study block for MAC2311 Exam 2 starts today at 4:00 PM.
          Reply STOP to opt out.
        </li>
        <li>
          ScholarCal: Advising Appointment is scheduled for Tue, Sep 8 at 10:00
          AM. View details: scholarcal.com/e/xxxxx. Reply STOP to opt out.
        </li>
      </ul>

      <h2>Carriers</h2>
      <p>
        Carriers are not liable for delayed or undelivered messages.
      </p>

      <h2>Privacy</h2>
      <p>
        Your mobile number and your SMS consent are used only to deliver the
        reminders described on this page. ScholarCal does not sell, rent, or
        share mobile opt-in information or consent with third parties, and does
        not share it with anyone for marketing or promotional purposes. Full
        detail is in our <Link href="/privacy">Privacy Policy</Link>, and the
        terms governing use of the Service are in our{' '}
        <Link href="/terms">Terms of Service</Link>.
      </p>
    </LegalPageLayout>
  )
}
