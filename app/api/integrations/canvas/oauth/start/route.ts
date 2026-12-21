/**
 * GET /api/integrations/canvas/oauth/start?domain=<institution>.instructure.com
 *
 * Initiates the Canvas OAuth 2.0 Authorization Code flow.
 * - Validates the institution domain (SSRF guard).
 * - Signs a short-lived state token (CSRF protection).
 * - Redirects the user to the Canvas authorization URL.
 *
 * Requires: CANVAS_OAUTH_CLIENT_ID, APP_SECRET, NEXT_PUBLIC_APP_URL env vars.
 */

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  validateCanvasDomain,
  createOAuthState,
  canvasAuthorizeUrl,
  CanvasOAuthError,
} from '@/lib/integrations/canvasOAuth'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    // ── 1. Auth — user must be logged in ────────────────────────────────────
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const userId = user.id

    // ── 2. Validate institution domain ───────────────────────────────────────
    const { searchParams } = new URL(request.url)
    const rawDomain = searchParams.get('domain') ?? ''

    let domain: string
    try {
      domain = validateCanvasDomain(rawDomain)
    } catch (err) {
      const msg = err instanceof CanvasOAuthError ? err.message : 'Invalid domain'
      return NextResponse.json({ error: msg }, { status: 400 })
    }

    // ── 3. Create signed state token (userId + domain + expiry) ─────────────
    const state = createOAuthState(userId, domain)

    // ── 4. Redirect to Canvas authorization URL ──────────────────────────────
    const authUrl = canvasAuthorizeUrl(domain, state)

    return NextResponse.redirect(authUrl)
  } catch (err) {
    const msg = err instanceof CanvasOAuthError ? err.message : 'Failed to start Canvas OAuth'
    console.error('[canvas/oauth/start]', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
