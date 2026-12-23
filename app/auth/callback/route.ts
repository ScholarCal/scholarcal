import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Database } from '@/types/supabase'
import { getMissingDisplayNamePatch, hasLinkedProviderIdentity } from '@/lib/auth/authUser'
import { resolveCallbackProvider, resolveReturnTo } from '@/lib/auth/signinRedirect'
import { sanitizeProviderErrorReason } from '@/lib/auth/signinErrors'
import { isLinkCallback, linkResultPath } from '@/lib/auth/signInMethods'
import { attributeReferralFromCookie } from '@/lib/referrals/attributeReferralFromCookie'
import { buildDesktopHandoffUrl, isDesktopHandoff, renderDesktopHandoffPage } from '@/lib/auth/desktopSignIn'

function getSupabasePublicKey() {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
}

function resolveExternalOrigin(request: NextRequest): string {
  const forwardedProto = request.headers.get('x-forwarded-proto')
  const forwardedHost = request.headers.get('x-forwarded-host')

  if (forwardedHost) {
    const proto = forwardedProto || 'https'
    return `${proto}://${forwardedHost}`
  }

  return new URL(request.url).origin
}

function buildSignInErrorUrl(
  origin: string,
  originalParams: URLSearchParams,
  returnTo: string,
  error: string,
  details: Record<string, string | null | undefined> = {},
): string {
  const url = new URL('/auth/signin', origin)
  url.searchParams.set('error', error)
  for (const [name, value] of Object.entries(details)) {
    if (value) url.searchParams.set(name, value)
  }
  if (originalParams.has('returnTo') || originalParams.has('next')) {
    url.searchParams.set('returnTo', returnTo)
  }
  return url.toString()
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const origin = resolveExternalOrigin(request)
  const code = searchParams.get('code')
  const returnTo = resolveReturnTo(searchParams)
  const expectedProvider = resolveCallbackProvider(searchParams)
  // SEC-016: a signed-in person connecting another login. The sign-in page sends
  // signed-in people straight on, so an error shown there would never be read.
  const linking = isLinkCallback(searchParams)
  const linkResult = (errorCode?: string, reason?: string) =>
    NextResponse.redirect(`${origin}${linkResultPath(expectedProvider, errorCode, reason)}`)

  // DSK-011: Mac desktop sign-in ran in the person's browser (so Touch ID
  // passkeys work). The PKCE verifier is in the app, not here, so don't
  // exchange: hand the code back to the app, which loads this route itself.
  if (isDesktopHandoff(searchParams)) {
    const failed = !searchParams.get('code')
    return new NextResponse(renderDesktopHandoffPage(buildDesktopHandoffUrl(searchParams), failed), {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
    })
  }

  // Supabase Auth reports a refused provider sign-in (a GitHub App without the
  // email permission, a callback URL GitHub does not recognise, the user
  // pressing Cancel) by redirecting here with error/error_description and no
  // code. That used to fall through to "missing_code", which hid the reason
  // from the person and from the logs.
  const providerError = searchParams.get('error')
  if (!code && providerError) {
    const reason = sanitizeProviderErrorReason(searchParams.get('error_description')) ?? providerError
    console.error('OAuth provider error:', {
      provider: expectedProvider,
      error: providerError,
      errorCode: searchParams.get('error_code'),
      description: reason,
    })
    if (linking) return linkResult(searchParams.get('error_code') ?? providerError, reason)
    return NextResponse.redirect(buildSignInErrorUrl(
      origin,
      searchParams,
      returnTo,
      'provider_error',
      { provider: expectedProvider, reason },
    ))
  }

  if (code) {
    const cookieStore = await cookies()
    const supabase = createServerClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      getSupabasePublicKey()!,
      {
        cookies: {
          getAll() {
            return cookieStore.getAll()
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options)
            })
          },
        },
      }
    )

    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      if (expectedProvider && !hasLinkedProviderIdentity(data.user, expectedProvider)) {
        const { data: identitiesData, error: identitiesError } = await supabase.auth.getUserIdentities()
        const linked = !identitiesError && hasLinkedProviderIdentity(
          { identities: identitiesData?.identities },
          expectedProvider,
        )

        if (!linked) {
          console.error('OAuth identity verification failed:', {
            expectedProvider,
            error: identitiesError?.message,
          })
          if (linking) return linkResult('identity_link_failed')
          return NextResponse.redirect(buildSignInErrorUrl(
            origin,
            searchParams,
            returnTo,
            'identity_link_failed',
            { provider: expectedProvider },
          ))
        }
      }

      if (linking) return linkResult()

      const namePatch = getMissingDisplayNamePatch(data.user)
      if (namePatch) {
        const { error: metadataError } = await supabase.auth.updateUser({ data: namePatch })
        if (metadataError) console.warn('Unable to save OAuth display-name fallback:', metadataError.message)
      }

      // Signed up from a friend's "Join me on ScholarCal" link. Never blocks sign-in.
      await attributeReferralFromCookie(cookieStore, data.user)

      return NextResponse.redirect(`${origin}${returnTo}`)
    }

    console.error('PKCE exchange error:', error)
    if (linking) return linkResult(error.code ?? 'callback_error')

    if (process.env.NODE_ENV !== 'production') {
      return NextResponse.json(
        {
          error: 'pkce_exchange_failed',
          code: error.code,
          message: error.message,
        },
        { status: 500 }
      )
    }

    return NextResponse.redirect(buildSignInErrorUrl(
      origin,
      searchParams,
      returnTo,
      'callback_error',
      { code: error.code ?? 'unknown' },
    ))
  }

  if (linking) return linkResult('missing_code')

  return NextResponse.redirect(buildSignInErrorUrl(
    origin,
    searchParams,
    returnTo,
    'callback_error',
    { code: 'missing_code' },
  ))
}
