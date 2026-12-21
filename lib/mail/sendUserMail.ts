import { z } from 'zod'
import {
  getGoogleConnection,
  ensureFreshToken as ensureFreshGoogleToken,
  sendGmail,
} from '@/lib/integrations/google'
import {
  getMicrosoftConnection,
  ensureFreshToken as ensureFreshMsToken,
  sendMicrosoftMail,
} from '@/lib/integrations/microsoft'
import { hasGmailScope, hasMicrosoftMailScope } from '@/lib/integrations/scopeCheck'
import { checkFeatureAccess } from '@/lib/billing/gates'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { AgentMailSignature } from '@/lib/mail/AgentMailSignature'
import { getMailAgentSenderName } from '@/lib/mail/agentDisclosure'

// One schema, shared by the session route (POST /api/mail/send) and the
// agent route (POST /api/public/v1/mail/send), so both validate identically.
export const sendMailSchema = z.object({
  provider: z.enum(['google', 'microsoft']),
  to: z.array(z.string().email()).min(1),
  cc: z.array(z.string().email()).optional().default([]),
  bcc: z.array(z.string().email()).optional().default([]),
  subject: z.string().min(1),
  body: z.string().min(1),
  attachments: z
    .array(z.object({
      filename: z.string().min(1),
      mimeType: z.string().min(1),
      contentBase64: z.string().min(1),
    }))
    .max(10)
    .optional(),
})

export type SendMailInput = z.infer<typeof sendMailSchema>

// Minimal view of the user this needs: id for ownership filters, and the
// metadata the agent-mail signature resolves a display name from.
export type MailUser = Parameters<typeof getMailAgentSenderName>[0] & { id: string }

export type SendUserMailResult = { status: number; body: Record<string, unknown> }

// Guard total attachment size (Gmail/Graph reject very large inline sends).
const MAX_ATTACHMENTS_BYTES = 20 * 1024 * 1024

function googleReconnectResult(): SendUserMailResult {
  return {
    status: 401,
    body: {
      error: 'auth_reconnect_required',
      provider: 'google',
      upgradeUrl: '/api/integrations/google/connect?scope=mail',
      message: 'Your Gmail connection expired. Please reconnect Gmail, then try sending again.',
    },
  }
}

/**
 * Send one email on the user's behalf through their connected Gmail or Outlook.
 *
 * Owns the whole send concern — billing gate, provider connection, scope check,
 * token refresh + one retry, agent-identity signature, and the best-effort audit
 * row — and returns a status + JSON body rather than a Response, so it can be
 * driven from a session route or an API-key route. `supabase` may be a session
 * client or an admin client; every query filters by `user.id` explicitly.
 */
export async function sendUserMail({
  supabase,
  user,
  input,
}: {
  supabase: any
  user: MailUser
  input: SendMailInput
}): Promise<SendUserMailResult> {
  const { provider, to, cc, bcc, subject, body: mailBody, attachments } = input
  // One class owns the attribution and the sign-off, so no send path can drift.
  const attributedBody = AgentMailSignature.forAuthUser(user).sign(mailBody)

  if (attachments && attachments.length > 0) {
    const totalBytes = attachments.reduce((sum, a) => sum + Math.ceil((a.contentBase64.length * 3) / 4), 0)
    if (totalBytes > MAX_ATTACHMENTS_BYTES) {
      return { status: 413, body: { error: 'Attachments exceed the 20MB limit.' } }
    }
  }

  // Fail closed if the authoritative provider entitlement is unavailable.
  try {
    const tier = await resolveFreshBillingTier(user.id)

    const startOfDay = new Date()
    startOfDay.setHours(0, 0, 0, 0)
    const { count: sendsToday } = await supabase
      .from('sent_emails')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .gte('sent_at', startOfDay.toISOString())

    const sendAccess = checkFeatureAccess(tier, 'gmail_send', sendsToday ?? 0)
    if (!sendAccess.allowed) {
      return { status: 403, body: { error: sendAccess.reason, code: 'UPGRADE_REQUIRED', remaining: 0 } }
    }
  } catch {
    return {
      status: 503,
      body: { error: 'Subscription access could not be verified', code: 'ENTITLEMENT_UNAVAILABLE' },
    }
  }

  if (provider === 'google') {
    const connection = await getGoogleConnection(supabase, user.id)
    if (!connection) {
      return { status: 404, body: { error: 'no_connection', provider, message: 'No Google connection found' } }
    }

    const { data: row } = await supabase
      .from('calendar_integrations')
      .select('scopes')
      .eq('user_id', user.id)
      .eq('provider', 'google')
      .maybeSingle()

    if (!hasGmailScope(row?.scopes ?? null)) {
      return {
        status: 403,
        body: {
          error: 'scope_required',
          provider: 'google',
          upgradeUrl: '/api/integrations/google/connect?scope=mail',
          message: 'Gmail send permission required. Please reconnect with mail scope.',
        },
      }
    }

    let fresh: Awaited<ReturnType<typeof ensureFreshGoogleToken>>
    try {
      fresh = await ensureFreshGoogleToken(supabase, connection)
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'GOOGLE_AUTH_EXPIRED') {
        return googleReconnectResult()
      }
      const msg = err instanceof Error ? err.message : 'Unknown error'
      return { status: 502, body: { error: 'gmail_send_failed', message: msg } }
    }

    let result: Awaited<ReturnType<typeof sendGmail>>
    try {
      result = await sendGmail(fresh, { to, cc, bcc, subject, body: attributedBody, attachments })
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'GOOGLE_AUTH_EXPIRED') {
        try {
          fresh = await ensureFreshGoogleToken(supabase, { ...fresh, tokenExpiresAt: null })
          result = await sendGmail(fresh, { to, cc, bcc, subject, body: attributedBody, attachments })
        } catch (retryErr: unknown) {
          if (retryErr instanceof Error && retryErr.message === 'GOOGLE_AUTH_EXPIRED') {
            return googleReconnectResult()
          }
          const msg = retryErr instanceof Error ? retryErr.message : 'Unknown error'
          return { status: 502, body: { error: 'gmail_send_failed', message: msg } }
        }
      } else if (err instanceof Error && err.message === 'GOOGLE_MAIL_SCOPE_MISSING') {
        return {
          status: 403,
          body: {
            error: 'scope_required',
            provider: 'google',
            upgradeUrl: '/api/integrations/google/connect?scope=mail',
            message: 'Gmail send permission required. Please reconnect with mail scope.',
          },
        }
      } else {
        const msg = err instanceof Error ? err.message : 'Unknown error'
        return { status: 502, body: { error: 'gmail_send_failed', message: msg } }
      }
    }

    // Audit log (best-effort)
    await supabase.from('sent_emails').insert({
      user_id: user.id,
      provider: 'google',
      recipient_to: to,
      recipient_cc: cc,
      recipient_bcc: bcc,
      subject,
      body_preview: attributedBody.slice(0, 500),
      provider_message_id: result.messageId,
    }).then(() => {}, () => {})

    return { status: 200, body: { success: true, provider: 'google', messageId: result.messageId } }
  }

  // Microsoft path
  const connection = await getMicrosoftConnection(supabase, user.id)
  if (!connection) {
    return { status: 404, body: { error: 'no_connection', provider, message: 'No Microsoft connection found' } }
  }

  const { data: row } = await supabase
    .from('calendar_integrations')
    .select('scopes')
    .eq('user_id', user.id)
    .eq('provider', 'microsoft')
    .maybeSingle()

  if (!hasMicrosoftMailScope(row?.scopes ?? null)) {
    return {
      status: 403,
      body: {
        error: 'scope_required',
        provider: 'microsoft',
        upgradeUrl: '/api/integrations/microsoft/connect?scope=mail',
        message: 'Outlook send permission required. Please reconnect with mail scope.',
      },
    }
  }

  let fresh = await ensureFreshMsToken(supabase, connection)
  try {
    await sendMicrosoftMail(fresh, { to, cc, bcc, subject, body: attributedBody, attachments })
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('401')) {
      try {
        fresh = await ensureFreshMsToken(supabase, { ...fresh, tokenExpiresAt: null })
        await sendMicrosoftMail(fresh, { to, cc, bcc, subject, body: attributedBody, attachments })
      } catch (retryErr: unknown) {
        const msg = retryErr instanceof Error ? retryErr.message : 'Unknown error'
        return { status: 502, body: { error: 'outlook_send_failed', message: msg } }
      }
    } else {
      const msg = err instanceof Error ? err.message : 'Unknown error'
      return { status: 502, body: { error: 'outlook_send_failed', message: msg } }
    }
  }

  // Audit log (best-effort)
  await supabase.from('sent_emails').insert({
    user_id: user.id,
    provider: 'microsoft',
    recipient_to: to,
    recipient_cc: cc,
    recipient_bcc: bcc,
    subject,
    body_preview: attributedBody.slice(0, 500),
  }).then(() => {}, () => {})

  return { status: 200, body: { success: true, provider: 'microsoft' } }
}
