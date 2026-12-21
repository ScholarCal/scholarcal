/**
 * lib/notifications/deliverEmail.ts
 *
 * Delivers email reminder notifications via the user's connected
 * Gmail or Outlook account.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { getGoogleConnection, ensureFreshToken as ensureFreshGoogle, sendGmail } from '@/lib/integrations/google'
import { getMicrosoftConnection, ensureFreshToken as ensureFreshMicrosoft, sendMicrosoftMail } from '@/lib/integrations/microsoft'
import { hasGmailScope, hasMicrosoftMailScope } from '@/lib/integrations/scopeCheck'

export type EmailDeliveryPayload = {
  title: string
  body: string
  payload?: Record<string, unknown>
}

export type EmailDeliveryResult = {
  success: boolean
  provider?: 'google' | 'microsoft'
  provider_message_id?: string | null
  error?: string
}

export async function deliverEmailReminder(
  supabase: SupabaseClient,
  userId: string,
  email: EmailDeliveryPayload,
): Promise<EmailDeliveryResult> {
  // Get user email
  const { data: userData, error: userError } = await supabase.auth.admin.getUserById(userId)
  if (userError || !userData?.user?.email) {
    return { success: false, error: 'Could not resolve user email address' }
  }

  const userEmail = userData.user.email

  // Try Google first
  const googleConn = await getGoogleConnection(supabase as any, userId)
  if (googleConn) {
    const { data: row } = await (supabase as any)
      .from('calendar_integrations')
      .select('scopes')
      .eq('user_id', userId)
      .eq('provider', 'google')
      .maybeSingle()

    if (hasGmailScope(row?.scopes ?? null)) {
      try {
        const fresh = await ensureFreshGoogle(supabase as any, googleConn)
        const result = await sendGmail(fresh, {
          to: [userEmail],
          subject: email.title,
          body: email.body,
        })
        return {
          success: true,
          provider: 'google',
          provider_message_id: result.messageId ?? null,
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Gmail send failed'
        if (message !== 'GOOGLE_AUTH_EXPIRED' && message !== 'GOOGLE_MAIL_SCOPE_MISSING') {
          return { success: false, provider: 'google', error: message }
        }
        // Fall through to try Microsoft
      }
    }
  }

  // Try Microsoft
  const msConn = await getMicrosoftConnection(supabase as any, userId)
  if (msConn) {
    const { data: row } = await (supabase as any)
      .from('calendar_integrations')
      .select('scopes')
      .eq('user_id', userId)
      .eq('provider', 'microsoft')
      .maybeSingle()

    if (hasMicrosoftMailScope(row?.scopes ?? null)) {
      try {
        const fresh = await ensureFreshMicrosoft(supabase as any, msConn)
        const result = await sendMicrosoftMail(fresh, {
          to: [userEmail],
          subject: email.title,
          body: email.body,
        })
        return {
          success: true,
          provider: 'microsoft',
          provider_message_id: result.messageId ?? null,
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Outlook send failed'
        return { success: false, provider: 'microsoft', error: message }
      }
    }
  }

  return {
    success: false,
    error: 'No email provider with mail scope connected. Connect Gmail or Outlook in Settings > Integrations.',
  }
}
