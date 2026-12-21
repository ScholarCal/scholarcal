import type { Metadata } from 'next'
import { Shield, Lock, Key, Eye, AlertTriangle, RefreshCw } from 'lucide-react'
import { FeatureCard } from '@/components/marketing/FeatureCard'

export const metadata: Metadata = {
  alternates: { canonical: '/security' },
  title: 'Security — ScholarCal',
  description:
    'ScholarCal security overview: encryption, access controls, token handling, and responsible disclosure.',
}

export default function SecurityPage() {
  return (
    <div className="container max-w-4xl py-16">
      <h1 className="text-3xl font-bold">Security</h1>
      <p className="mt-4 text-muted-foreground">
        ScholarCal is built with security as a core requirement, not an
        afterthought. Here is how we protect your data.
      </p>

      <div className="mt-12 grid gap-6 sm:grid-cols-2">
        <FeatureCard
          icon={Lock}
          title="Encryption"
          description="All data is encrypted in transit (TLS 1.2+) and at rest. Database-level encryption via Supabase infrastructure."
        />
        <FeatureCard
          icon={Key}
          title="OAuth-Based Linking"
          description="Calendar connections use OAuth 2.0 — we never ask for or store your third-party passwords."
        />
        <FeatureCard
          icon={Shield}
          title="Row-Level Security"
          description="Every database query is scoped to your user ID via Supabase RLS policies. No user can access another's data."
        />
        <FeatureCard
          icon={Eye}
          title="Audit Logging"
          description="Event creation, updates, and deletions are logged in the audit_events table with timestamps and source tracking."
        />
        <FeatureCard
          icon={RefreshCw}
          title="Token Refresh"
          description="OAuth tokens are refreshed automatically with optimistic locking to prevent race conditions during concurrent syncs."
        />
        <FeatureCard
          icon={AlertTriangle}
          title="Disconnect = Access Off"
          description="When you disconnect an integration, ScholarCal immediately stops using its tokens and stops syncing. Delete your account to remove all synced data."
        />
      </div>

      <section className="mt-16">
        <h2 className="mb-4 text-2xl font-bold">Responsible Disclosure</h2>
        <p className="text-muted-foreground">
          If you discover a security vulnerability, please report it
          responsibly. We appreciate your help in keeping ScholarCal safe.
        </p>
        <div className="mt-6 rounded-lg border bg-muted/40 p-6">
          <h3 className="font-semibold">How to Report</h3>
          <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
            <li>
              Email{' '}
              <a
                href="mailto:hello@scholarcal.com"
                className="text-primary underline underline-offset-4"
              >
                hello@scholarcal.com
              </a>{' '}
              with a description of the vulnerability.
            </li>
            <li>Include steps to reproduce, impact assessment, and any proof-of-concept.</li>
            <li>We will acknowledge receipt within 48 hours and provide updates on remediation.</li>
            <li>Please do not publicly disclose the vulnerability until we have addressed it.</li>
          </ul>
        </div>
      </section>

      <section className="mt-16">
        <h2 className="mb-4 text-2xl font-bold">Access Controls</h2>
        <ul className="space-y-2 text-muted-foreground">
          <li>All API routes require Supabase authentication via session cookies or API keys.</li>
          <li>Service-role access is limited to edge functions and server-side operations.</li>
          <li>Calendar feed tokens are unique per-user and can be regenerated at any time.</li>
          <li>Shared calendar access uses role-based permissions (owner, editor, viewer).</li>
        </ul>
      </section>
    </div>
  )
}
