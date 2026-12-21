import type { Metadata } from 'next'
import { LegalPageLayout } from '@/components/marketing/LegalPageLayout'

export const metadata: Metadata = {
  alternates: { canonical: '/terms' },
  title: 'Terms of Service — ScholarCal',
  description: 'ScholarCal Terms of Service.',
}

export default function TermsPage() {
  return (
    <LegalPageLayout title="Terms of Service" lastUpdated="July 15, 2026">
      <h2>1. Acceptance of Terms</h2>
      <p>
        By accessing or using ScholarCal (&quot;the Service&quot;), you agree to be
        bound by these Terms of Service. If you do not agree, do not use the
        Service.
      </p>

      <h2>2. Account Registration</h2>
      <p>
        You must provide accurate information when creating an account. You are
        responsible for maintaining the security of your account credentials and
        for all activity under your account.
      </p>

      <h2>3. Acceptable Use</h2>
      <p>You agree not to:</p>
      <ul>
        <li>Use the Service for any unlawful purpose</li>
        <li>Attempt to gain unauthorized access to other accounts or systems</li>
        <li>Scrape, crawl, or harvest data from the Service without permission</li>
        <li>Send spam or unsolicited messages through the Service</li>
        <li>Interfere with the availability or performance of the Service</li>
      </ul>

      <h2>4. Subscriptions and Billing</h2>
      <p>
        ScholarCal offers Free, Plus, and Pro plans. Paid plans renew monthly or
        annually, depending on the option shown at checkout, until canceled. Web,
        browser-extension, and directly distributed desktop purchases are
        processed by Stripe. Purchases made inside an App Store version are
        processed through Apple StoreKit. Both purchase channels unlock the same
        logical ScholarCal plan for the signed-in account; you should not purchase
        the same plan twice.
      </p>
      <p>
        Some features use weekly allowances, including new notes, recorded
        meetings, transcription minutes, and model-backed AI scheduling requests.
        Allowances reset each Monday at 00:00 UTC and do not roll over. Reading,
        exporting, and editing content you already created remains available when
        an allowance is exhausted or a paid plan ends. Current limits and prices
        are displayed on the Pricing page and at any in-product upgrade prompt.
      </p>
      <p>
        You may cancel at any time. Stripe subscriptions remain active through
        the paid period and can be managed in ScholarCal Billing settings. App
        Store subscriptions are managed through your Apple account. Canceling a
        subscription downgrades the account rather than deleting its data; account
        data remains until you delete the account under Settings or retention is
        otherwise required by law.
      </p>
      <p>
        Except where required by law, completed Stripe billing periods are
        non-refundable. Contact <a href="mailto:hello@scholarcal.com">hello@scholarcal.com</a>{' '}
        if you believe a charge was made in error. Apple controls refunds for App
        Store purchases under Apple&apos;s refund process. Prices may exclude taxes
        that the applicable payment provider is required to collect.
      </p>

      <h2>5. Intellectual Property</h2>
      <p>
        You retain ownership of all data you input into the Service. ScholarCal
        retains ownership of the Service, its code, design, and documentation.
      </p>

      {/*
        SMS terms live here, not only on /sms, because carrier review checks the
        Terms and Conditions URL itself. The campaign was rejected under error
        30882 (TERMS_AND_CONDITIONS_URL) when this section did not exist.
      */}
      <h2>6. SMS Messaging Terms</h2>
      <p>
        ScholarCal operates an optional SMS reminder program, &ldquo;ScholarCal
        Calendar Reminders.&rdquo; Full program details are on our{' '}
        <a href="/sms">SMS Reminders</a> page.
      </p>
      <ul>
        <li>
          <strong>Consent.</strong> SMS is off by default. You opt in inside the
          product by entering your own mobile number in Settings &rarr;
          Notifications, ticking the consent checkbox, and entering a six-digit
          verification code sent to that number. Consent to receive text messages
          is not a condition of purchasing any goods or services, and is never
          bundled with account signup or with acceptance of these Terms.
        </li>
        <li>
          <strong>What we send.</strong> Recurring automated reminders about your
          own calendar items: events, assignments, deadlines, study blocks,
          appointments, and shared-calendar invitations. We do not send marketing
          or promotional text messages.
        </li>
        <li>
          <strong>Message frequency.</strong> Message frequency varies and depends
          on your own calendar and reminder settings.
        </li>
        <li>
          <strong>Cost.</strong> ScholarCal does not charge for SMS reminders.
          Message and data rates may apply from your mobile carrier.
        </li>
        <li>
          <strong>Opt out.</strong> Reply STOP to any message to unsubscribe. You
          will receive one confirmation message and nothing further. You may also
          remove your number in Settings &rarr; Notifications. Reply START to
          resubscribe.
        </li>
        <li>
          <strong>Help.</strong> Reply HELP to any message, or email{' '}
          <a href="mailto:hello@scholarcal.com">hello@scholarcal.com</a>.
        </li>
        <li>
          <strong>Carriers.</strong> Carriers are not liable for delayed or
          undelivered messages. Delivery is subject to effective transmission by
          your carrier and is not guaranteed.
        </li>
        <li>
          <strong>Privacy.</strong> No mobile information is shared with third
          parties or affiliates for marketing or promotional purposes. See our{' '}
          <a href="/privacy">Privacy Policy</a>.
        </li>
      </ul>

      <h2>7. Limitation of Liability</h2>
      <p>
        The Service is provided &quot;as is&quot; without warranties of any kind.
        ScholarCal shall not be liable for any indirect, incidental, or
        consequential damages arising from your use of the Service.
      </p>

      <h2>8. Termination</h2>
      <p>
        We may suspend or terminate your account if you violate these Terms. You
        may delete your account at any time through Settings. Deleting a
        ScholarCal account does not itself cancel billing managed by Apple; cancel
        an active App Store subscription through Apple before deleting the
        account.
      </p>

      <h2>9. Changes to Terms</h2>
      <p>
        We may update these Terms from time to time. We will notify you of
        material changes via email or in-app notification. Continued use after
        changes constitutes acceptance.
      </p>

      <h2>10. Contact</h2>
      <p>
        Questions about these Terms? Contact us at{' '}
        <a href="mailto:hello@scholarcal.com">hello@scholarcal.com</a>.
      </p>
    </LegalPageLayout>
  )
}
