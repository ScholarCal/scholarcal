import type { Metadata } from 'next'
import { LegalPageLayout } from '@/components/marketing/LegalPageLayout'

export const metadata: Metadata = {
  alternates: { canonical: '/privacy' },
  title: 'Privacy Policy — ScholarCal',
  description: 'ScholarCal Privacy Policy — what we collect, why, and how we protect it.',
}

export default function PrivacyPage() {
  return (
    <LegalPageLayout title="Privacy Policy" lastUpdated="December 23, 2026">
      <h2>1. Information We Collect</h2>
      <p>We collect the following categories of information:</p>
      <ul>
        <li>
          <strong>Account information</strong> — email address, name, and profile
          picture provided by your OAuth provider (Google, Microsoft, Apple, or
          GitHub), or the email address for an account that ScholarCal creates
          for authorized review or support use. Authentication passwords are
          stored as one-way credentials by Supabase Auth.
        </li>
        <li>
          <strong>Contact and notification information</strong> — a phone number
          you choose to verify for SMS, email notification preferences, push
          notification device tokens, reminder settings, and opt-in or opt-out
          timestamps.
        </li>
        <li>
          <strong>Calendar data</strong> — events, assignments, and calendar
          metadata imported from connected sources (Google Calendar, Microsoft 365,
          Canvas LMS, iCal feeds).
        </li>
        <li>
          <strong>Usage data</strong> — feature usage, AI assistant conversations,
          weekly allowance counters, and interaction patterns used to operate,
          secure, and improve the Service.
        </li>
        <li>
          <strong>Subscription data</strong> — your logical plan, purchase
          provider, subscription status, renewal period, and product identifier.
          Payment-card details are collected by Stripe or Apple and are not
          stored by ScholarCal.
        </li>
        <li>
          <strong>Shared workspace data</strong> — contacts, shared-calendar
          memberships, event invitations and responses, availability preferences,
          and agent messages you choose to exchange with another ScholarCal user.
        </li>
        <li>
          <strong>Notes and study data</strong> — notes you create or explicitly
          import, note revisions, transcripts, courses, study sessions, and study
          timer activity.
        </li>
        <li>
          <strong>Meeting and lecture data</strong> — recording titles, recording
          consent confirmation, audio you choose to capture, transcripts,
          summaries, and related meeting artifacts.
        </li>
        <li>
          <strong>Integration tokens</strong> — OAuth access and refresh tokens
          for connected services, stored encrypted per-user.
        </li>
      </ul>

      <h2>2. How We Use Your Data</h2>
      <ul>
        <li>Display your calendar events in a unified view on web, mobile, desktop, and extension clients</li>
        <li>Power the AI scheduling assistant</li>
        <li>Sync events between connected calendar providers</li>
        <li>Send reminders and notifications you configure</li>
        <li>Save notes, track study sessions, and transcribe recordings you start</li>
        <li>Improve service reliability and features</li>
      </ul>

      <h2 id="browser-extension">3. ScholarCal Browser Extension</h2>
      <p>
        The ScholarCal browser extension brings your ScholarCal workspace into a
        browser side panel and adds ScholarCal calendar context to supported
        Canvas LMS pages. On first use, it shows a data disclosure and waits for
        you to choose &quot;Agree and continue&quot; before connecting your account,
        loading workspace data, or activating the Canvas enhancement. It does not
        collect your general browsing history.
      </p>
      <ul>
        <li>
          <strong>Canvas page access</strong> — on supported Canvas pages, the
          extension reads the page URL and the assignment or calendar information
          needed to show the calendar embed and assignment quick actions. Canvas
          assignment details are sent to ScholarCal when you ask ScholarCal to
          schedule study time for that assignment.
        </li>
        <li>
          <strong>Local extension storage</strong> — the extension stores a
          ScholarCal refresh credential, a short-lived event cache, unsaved note
          drafts, a copy of your chosen background, and workspace preferences in Chrome
          extension storage. Authentication credentials and cached workspace data are
          restricted to trusted extension contexts. Signing out removes the
          credential, event cache, and note drafts; removing the extension clears its local
          storage.
        </li>
        <li>
          <strong>Background customization</strong> — uploaded images are resized and
          saved privately to your ScholarCal account so the same background appears
          on the website, app, and extension. Images are resized and their metadata
          removed before storage. The extension keeps a local cached copy for
          display. Bundled presets work offline. Your background is visible only to
          you, and is never shown to other users or used for advertising. You can
          change or clear it at any time in Settings, and deleting your account
          deletes it.
        </li>
        <li>
          <strong>Notes and imports</strong> — pasted notes or transcripts are sent
          to ScholarCal only after you explicitly confirm an import or save action.
        </li>
        <li>
          <strong>Microphone and shared-tab audio</strong> — the recorder starts
          only after you confirm that everyone present has given permission to be
          recorded, press Start recording, and approve the browser&apos;s media
          permission prompt when requested.
          Shared-tab audio is captured only when you select that option and choose
          a tab in Chrome. Audio segments are sent securely to ScholarCal and its
          transcription processor to create transcripts and summaries. Stopping a
          recording releases the selected media sources.
        </li>
        <li>
          <strong>ScholarCal account data</strong> — the extension retrieves the
          calendars, events, notes, study data, and meeting artifacts needed for
          the features you choose to use. It sends event edits, AI requests, study
          entries, note changes, and recording data when you perform those actions.
        </li>
        <li>
          <strong>Plan and allowance data</strong> — the extension may receive
          your ScholarCal plan, feature usage, remaining weekly allowances, and
          reset time so it can explain a limit and offer a contextual upgrade
          link. It does not receive card details or payment history.
        </li>
      </ul>
      <p>
        ScholarCal does not sell extension data, use it for personalized
        advertising, or transfer it for credit or lending decisions. The use of
        information received from Google APIs will adhere to the Chrome Web Store
        User Data Policy, including the Limited Use requirements.
      </p>

      <h2 id="google-user-data">3a. Google User Data</h2>
      <p>
        This section explains exactly which Google user data ScholarCal accesses,
        why, and how it is handled. It applies to the ScholarCal website, desktop
        and mobile apps, and browser extension whenever you connect a Google
        account.
      </p>
      <h3>Data we access</h3>
      <ul>
        <li>
          <strong>Basic profile</strong> (Google Sign-In: name, email address,
          profile picture) to create and identify your ScholarCal account.
        </li>
        <li>
          <strong>Google Calendar</strong> (<code>calendar</code> scope): your
          calendars and events, so ScholarCal can show them in a unified view,
          find free time, and create, update or cancel the events you schedule
          through ScholarCal.
        </li>
        <li>
          <strong>Gmail send and drafts</strong> (<code>gmail.send</code>,{' '}
          <code>gmail.compose</code>, optional): to send, or save as a Gmail draft,
          an email you wrote or approved in ScholarCal, such as a meeting
          follow-up or scheduling reply. ScholarCal never sends email on its own.
        </li>
        <li>
          <strong>Gmail inbox</strong> (<code>gmail.readonly</code>,{' '}
          <code>gmail.modify</code>, optional and only if you turn on inbox
          features): message headers (sender, recipients, subject, date), snippet
          and, when you open or act on a message, its body, so ScholarCal can show
          your inbox, search it, and help you draft replies. <code>gmail.modify</code>{' '}
          is used only to archive, label or mark messages read under inbox rules
          you create.
        </li>
      </ul>
      <h3>How we use it</h3>
      <p>
        Google user data is used only to provide and improve the user-facing
        features described above, at your request. We do not use Google user data
        for advertising, do not sell it, do not use it to determine credit-
        worthiness or for lending, and do not allow humans to read it except with
        your explicit consent for a specific message (for example, a support
        request), when necessary for security or abuse investigations, or to
        comply with law.
      </p>
      <h3>AI processing</h3>
      <p>
        When you ask the assistant to work with an event or email (for example,
        to draft a reply or search your inbox), the relevant content is sent to
        our AI processor, OpenAI, through its API to generate the response or a
        search index entry for your account only. OpenAI does not use API data to
        train its models. ScholarCal does not use Google user data to develop,
        improve or train generalized or non-personalized AI or machine-learning
        models. ScholarCal does not generate, edit or manipulate images of people,
        and never uses Google user data to create sexual, intimate or
        non-consensual imagery of anyone.
      </p>
      <h3>Sharing</h3>
      <p>
        Google user data is shared only with the processors listed in Section 5
        that are needed to run the feature you use (Supabase for storage, OpenAI
        for the AI processing above), under contracts that limit them to
        processing it on our behalf. It is never shared with other users unless
        you explicitly share a calendar or send a message to them.
      </p>
      <h3>Storage, protection, retention and deletion</h3>
      <p>
        Google data is stored in our Supabase database, encrypted in transit
        (TLS) and at rest, isolated per account, and OAuth tokens are encrypted
        and used only on our servers. Synced events and inbox messages are kept
        while the Google connection is active. Disconnecting Google in Settings →
        Integrations immediately stops ScholarCal from accessing your Google
        account and ends syncing. To also revoke the grant on Google&apos;s side,
        remove ScholarCal at{' '}
        <a href="https://myaccount.google.com/permissions">
          myaccount.google.com/permissions
        </a>
        . Deleting your account permanently removes all Google data, including
        synced events, inbox messages and their search index, within 30 days. To
        delete synced Google data without deleting your account, email
        hello@scholarcal.com and we will remove it within 30 days.
      </p>
      <h3>Limited Use</h3>
      <p>
        ScholarCal&apos;s use and transfer to any other app of information received
        from Google APIs will adhere to the{' '}
        <a href="https://developers.google.com/terms/api-services-user-data-policy">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2>4. Data Storage and Security</h2>
      <p>
        ScholarCal account data is stored in Supabase with row-level security
        (RLS) enforcement. Data is encrypted in transit (TLS) and at rest. OAuth
        tokens are stored per-user and are never shared between accounts. The
        installed mobile app stores its refresh credential and local drafts in
        operating-system-protected application storage. Local browser-extension
        data is described in Section 3.
      </p>

      <h2>5. Third-Party Processors</h2>
      <p>We use the following third-party services:</p>
      <ul>
        <li><strong>Supabase</strong> — database, auth, and edge functions</li>
        <li><strong>Stripe</strong> — checkout and subscription billing for web, browser-extension, and directly distributed desktop purchases</li>
        <li><strong>Apple</strong> — StoreKit subscription billing for purchases made in App Store versions of ScholarCal</li>
        <li><strong>Apple Push Notification service</strong> — delivery of mobile notifications to devices you register</li>
        <li><strong>OpenAI</strong> — AI assistance, recording transcription, meeting artifact generation, the public website chat (your messages and, if you are signed in and ask about your account, your plan, usage and calendar connection status), and drafting a private first reply to support messages (your message and the subject lines of other open tickets)</li>
        <li><strong>Twilio</strong> — SMS reminders (phone number and message content)</li>
        <li><strong>Google and Microsoft</strong> — calendar integrations you connect, including events you direct ScholarCal to create or update</li>
        <li><strong>Canvas</strong> — read-only assignment and calendar data from the education integration you connect</li>
        <li><strong>ElevenLabs</strong> — live meeting transcription on paid plans (audio streamed from your device while you record) and spoken replies (the text being read aloud)</li>
        <li><strong>Anthropic</strong> — ordering the possible times when your agent arranges a meeting (its title, your note and the times)</li>
        <li><strong>Supadata</strong> — captions for YouTube videos you ask ScholarCal to summarize (the video link)</li>
        <li><strong>Zoom</strong> — creating and joining meetings when you connect Zoom (meeting title, time and description)</li>
        <li><strong>Resend</strong> — delivery of reminder emails (your email address and the reminder)</li>
        <li><strong>MetaMask (ConsenSys)</strong> — when you sign in or link a wallet with MetaMask and no MetaMask browser extension is installed, MetaMask Connect relays the connection and signature request (your wallet address and the sign-in message) between ScholarCal and your MetaMask app. ScholarCal uses MetaMask Connect, which is the copyright of ConsenSys Software Inc., under ConsenSys&apos;s license.</li>
        <li><strong>Vercel</strong> — hosting for the website and API, storage of schedule files and drawing images you upload, and website usage and speed measurements</li>
      </ul>
      <h3>Your choice about AI</h3>
      <p>
        OpenAI, ElevenLabs, Anthropic and Supadata receive your data only to run AI
        features. The iPhone app asks for your permission before it sends anything
        to them. On any device you can turn <strong>AI features</strong> off in
        Settings; ScholarCal then stops sending your account&apos;s data to these
        companies, including in the background, and your calendar, tasks and notes
        keep working.
      </p>
      {/*
        Carrier review checks the privacy policy for this specific disclosure and
        rejected the A2P campaign under error 30908 without it. The first two
        sentences are the standard wording carriers look for and should be left
        intact rather than paraphrased.
      */}
      <h2>5a. SMS and Mobile Information</h2>
      <p>
        <strong>
          No mobile information will be shared with third parties or affiliates
          for marketing or promotional purposes. All the above categories exclude
          text messaging originator opt-in data and consent; this information will
          not be shared with any third parties.
        </strong>
      </p>
      <p>
        Your mobile phone number and your SMS consent are collected only to
        deliver the calendar reminders you asked for, and are never sold or
        rented. Twilio is listed above solely as the carrier gateway that
        transmits those messages; it is a processor acting on ScholarCal&apos;s
        instructions, not a recipient of your consent. The full messaging program
        disclosure — including opt-in steps, message frequency, and opt-out
        instructions — is on our <a href="/sms">SMS Reminders</a> page, and the
        governing terms are in section 6 of our{' '}
        <a href="/terms">Terms of Service</a>.
      </p>
      <p>
        <strong>Message frequency.</strong> Message frequency varies. ScholarCal
        sends SMS reminders only for calendar items you created or subscribed to,
        at the reminder times you choose, so the number of messages depends
        entirely on your own schedule. <strong>Message and data rates may
        apply.</strong> ScholarCal does not charge for SMS reminders; your mobile
        carrier may. Reply STOP to any message to unsubscribe, or HELP for help.
      </p>

      <h2>6. Data Retention and Deletion</h2>
      <p>
        Your data is retained as long as your account is active. When you
        disconnect an integration, ScholarCal immediately stops using its tokens
        and stops syncing; data already synced stays in your account until you
        delete it or delete your account. When you delete your account, all data
        is permanently removed within 30 days.
      </p>

      <h2>7. Your Rights</h2>
      <p>You have the right to:</p>
      <ul>
        <li>Access your data via the API or Settings export</li>
        <li>Correct inaccurate information</li>
        <li>Delete your account and all associated data</li>
        <li>Disconnect any integration at any time</li>
        <li>Export your events via iCal feed</li>
        <li>Revoke browser media permissions or remove the extension at any time</li>
      </ul>

      <h2>8. Education Data (FERPA)</h2>
      <p>
        When used with Canvas LMS, ScholarCal reads assignment and calendar
        data in read-only mode. We do not write to or modify any LMS data. Canvas
        data is treated with the same security and retention policies as all other
        user data.
      </p>

      <h2>9. Changes to This Policy</h2>
      <p>
        We will notify you of material changes via email or in-app notification.
        The &quot;last updated&quot; date at the top of this page reflects the most recent
        revision.
      </p>

      <h2>10. Contact</h2>
      <p>
        Privacy questions? Contact us at{' '}
        <a href="mailto:hello@scholarcal.com">hello@scholarcal.com</a>.
      </p>
    </LegalPageLayout>
  )
}
