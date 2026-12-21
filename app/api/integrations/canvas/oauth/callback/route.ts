/**
 * GET /api/integrations/canvas/oauth/callback?code=...&state=...
 *
 * Handles the Canvas OAuth 2.0 Authorization Code callback.
 * - Verifies state token (CSRF + expiry).
 * - Exchanges authorization code for access + refresh tokens (server-side only).
 * - Stores tokens in calendar_integrations.
 * - Marks any previous expired connection as active.
 * - Redirects to the dashboard on success, /auth/error on failure.
 *
 * Tokens are NEVER sent to the browser.
 */

import { NextResponse } from 'next/server'
import { runCanvasSync } from '@/lib/integrations/syncWorker'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  verifyOAuthState,
  exchangeCanvasCode,
  persistCanvasOAuthTokens,
  CanvasOAuthError,
} from '@/lib/integrations/canvasOAuth'

export const dynamic = 'force-dynamic'

const SUCCESS_REDIRECT = '/?canvas_connected=1'
const ERROR_REDIRECT = '/auth/error?error=canvas_oauth_failed'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const errorParam = searchParams.get('error')

  // ── User denied access ───────────────────────────────────────────────────
  if (errorParam) {
    console.warn('[canvas/oauth/callback] User denied OAuth:', errorParam)
    return NextResponse.redirect(new URL('/auth/error?error=canvas_oauth_denied', request.url))
  }

  if (!code || !state) {
    return NextResponse.redirect(new URL(ERROR_REDIRECT, request.url))
  }

  try {
    // ── 1. Verify state token (CSRF + expiry) ────────────────────────────────
    const statePayload = verifyOAuthState(state)
    const { userId, domain } = statePayload

    // ── 2. Exchange code for tokens (server-side only) ───────────────────────
    const tokens = await exchangeCanvasCode(domain, code)

    // ── 3. Persist tokens in calendar_integrations ───────────────────────────
    // Use service-role client so we can write even if the user's session
    // cookie hasn't been set yet at this point in the redirect flow.
    const supabase = createAdminClient()

    await persistCanvasOAuthTokens(supabase, userId, domain, tokens)

    const sync = await runCanvasSync(supabase, userId)
    if (sync.status !== 'success') {
      return NextResponse.redirect(new URL('/settings?tab=integrations', request.url))
    }

    // ── 4. Redirect to dashboard ─────────────────────────────────────────────
    return NextResponse.redirect(new URL(SUCCESS_REDIRECT, request.url))
  } catch (err) {
    const msg = err instanceof CanvasOAuthError ? err.message : 'Unknown error'
    const code_field = err instanceof CanvasOAuthError ? err.code : 'UNKNOWN'
    console.error('[canvas/oauth/callback]', code_field, msg)

    const isStateProblem = code_field === 'INVALID_STATE' || code_field === 'STATE_EXPIRED'
    const redirectError = isStateProblem ? 'canvas_oauth_state_invalid' : 'canvas_oauth_failed'

    return NextResponse.redirect(new URL(`/auth/error?error=${redirectError}`, request.url))
  }
}
