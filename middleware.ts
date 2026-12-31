import {createAdminClient} from '@/lib/supabase/admin'
import {enabled} from '@/lib/mcpOAuth/config'
import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Database } from '@/types/supabase'
import { applyMobileCorsHeaders } from '@/lib/http/mobileCors'
import { resolveAuthenticatedAuthDestination } from '@/lib/auth/signinRedirect'

function getSupabasePublicKey() {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
}

export async function middleware(request: NextRequest) {
  const hostname = request.nextUrl.hostname.toLowerCase()
  if (hostname === 'scholarcalendar.com' || hostname === 'www.scholarcalendar.com') {
    const redirectUrl = new URL(request.url)
    redirectUrl.protocol = 'https:'
    redirectUrl.hostname = 'scholarcal.com'
    return NextResponse.redirect(redirectUrl, 308)
  }

  const { pathname } = request.nextUrl

  // Auth callback MUST pass through before any Supabase token operations.
  // Calling getUser() here can write cookie mutations that corrupt the PKCE
  // code_verifier before the route handler reads it.
  if (pathname === '/auth/wallet' || pathname === '/auth/callback' || pathname === '/auth/extension-callback') {
    return NextResponse.next()
  }

  // Static assets and API routes — no middleware auth needed. API handlers
  // still authenticate individually; middleware only opts trusted packaged
  // Capacitor origins into CORS without changing same-origin web behavior.
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/images') ||
    pathname.startsWith('/audio/learn/') || // voice summaries on public /learn pages
    pathname.startsWith('/icons/') ||
    pathname.startsWith('/vendor') ||
    pathname.startsWith('/videos') ||
    pathname.startsWith('/.well-known/') ||
    pathname === '/icon.png' ||
    pathname === '/apple-icon.png' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/push-sw.js'
  ) {
    return NextResponse.next()
  }

  if (pathname.startsWith('/api')) {
    const origin = request.headers.get('origin')
    if (request.method === 'OPTIONS') {
      const preflight = new NextResponse(null, { status: 204 })
      if (applyMobileCorsHeaders(preflight.headers, origin)) return preflight
    }

    const response = NextResponse.next()
    applyMobileCorsHeaders(response.headers, origin)
    return response
  }

  // Public marketing / docs / legal pages — pass through (still refresh cookies)
  const PUBLIC_PATHS = [
    '/', '/product', '/pricing', '/about', '/contact',
    '/integrations', '/docs', '/security', '/changelog',
    // '/sms' must stay public: carriers verify the A2P opt-in disclosure
    // anonymously, and a redirect to sign-in reads to them as an unverifiable
    // Call to Action (campaign rejection 30909).
    '/terms', '/privacy', '/sms', '/download', '/downloads', '/scholarcal',
    '/world', '/enterprise', '/agents',
    // The Help Center is static how-to copy with no account data (SEO-004).
    '/help', '/learn',
    // The blog and its RSS feed (/blog/rss.xml) are public marketing copy (BLG-002).
    '/blog',
    '/robots.txt', '/sitemap.xml', '/llms.txt',
    // "Join me on ScholarCal" links are opened by people without an account.
    '/r',
    // Calendar invitation cards must be visible to link-preview crawlers and
    // to invitees before they have a ScholarCal account.
    '/join', '/join/org',
    // Booking links are opened and booked by guests with no account (BKL-001).
    '/book',
    '/skill.md', '/skills.md', '/openapi.yaml',
    // `curl -fsSL https://scholarcal.com/install.sh | sh` runs signed out (DSK-006).
    '/install.sh',
  ]
  const isPublicPath = PUBLIC_PATHS.some(p =>
    pathname === p || (p !== '/' && pathname.startsWith(p + '/'))
  )
  // The slug in /book/<slug> is a bearer link, like /i/<token>: keep it out of
  // caches, Referer headers and search indexes.
  if (pathname === '/join/org' || pathname.startsWith('/shared-event/') || pathname === '/i' || pathname.startsWith('/i/') || pathname.startsWith('/book/')) {
    const response = NextResponse.next({ request })
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.set('Referrer-Policy', 'no-referrer')
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive')
    return response
  }
  if (isPublicPath) {
    return NextResponse.next({ request })
  }

  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    getSupabasePublicKey()!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options)
          })
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  // Auth pages: already signed in → redirect to app
  if (pathname.startsWith('/auth')) {
    if (user) {
      return NextResponse.redirect(new URL(
        resolveAuthenticatedAuthDestination(pathname, request.nextUrl.searchParams),
        request.url,
      ))
    }
    return supabaseResponse
  }

  // Protected routes: no session → redirect to sign-in
  if (!user) {
    const returnTo = `${pathname}${request.nextUrl.search}`
    return NextResponse.redirect(new URL('/auth/signin?returnTo=' + encodeURIComponent(returnTo), request.url))
  }

  if(enabled() && pathname.replace(/\/$/,'')==='/oauth/authorize'){
    const {data,error}=await (createAdminClient() as any).rpc('mcp_limit',{k:'authorize:'+user.id, maximum:30,seconds:3600})
    if(error || !data)return new NextResponse('Too many requests. Try again later.',{status:error?503:429})
    supabaseResponse.headers.set('Content-Security-Policy',"frame-ancestors 'none'")
    supabaseResponse.headers.set('Cache-Control','private, no-store')
    supabaseResponse.headers.set('Referrer-Policy','no-referrer')
  }
  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|images|api/auth).*)',
  ],
}
