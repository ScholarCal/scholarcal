import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { middleware } from './middleware'

// Only reached by paths that are NOT public: a signed-out visitor.
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}))

describe('public ScholarCal agent surfaces', () => {
  it.each([
    '/scholarcal', '/skill.md', '/skills.md', '/openapi.yaml', '/agents',
    '/robots.txt', '/llms.txt', '/sitemap.xml',
    '/.well-known/agent.json', '/.well-known/agent-card.json',
  ])(
    'passes %s through without an authentication redirect',
    async (path) => {
      const response = await middleware(new NextRequest(`https://scholarcal.com${path}`))
      expect(response.status).toBe(200)
      expect(response.headers.get('location')).toBeNull()
      expect(response.headers.get('x-middleware-next')).toBe('1')
    },
  )
})

describe('guest booking links (BKL-001)', () => {
  // Booking links are opened and booked by people with no ScholarCal account;
  // a sign-in redirect makes the link useless to exactly that audience.
  it('TC-BKL-01: passes /book/<slug> through without an authentication redirect', async () => {
    const response = await middleware(new NextRequest('https://scholarcal.com/book/book-0123456789abcdef01234567'))
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('x-middleware-next')).toBe('1')
    // The slug is a bearer link: keep it out of caches, Referer headers and indexes.
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('x-robots-tag')).toContain('noindex')
  })

  it('TC-BKL-01: the public booking APIs are not redirected', async () => {
    const response = await middleware(new NextRequest('https://scholarcal.com/api/book/book-0123456789abcdef01234567/availability'))
    expect(response.headers.get('location')).toBeNull()
  })

  it('TC-BKL-01: does not open look-alike app paths', async () => {
    const response = await middleware(new NextRequest('https://scholarcal.com/bookings'))
    expect(response.headers.get('location')).toContain('/auth/signin')
  })
})

describe('public marketing surfaces', () => {
  it('LRN-001: opens the learning library and its lessons, keeping similar paths private', async () => {
    for (const path of ['/learn', '/learn/what-is-web3', '/learn/set-up-your-agent', '/audio/learn/what-is-web3.mp3']) {
      const response = await middleware(new NextRequest('https://scholarcal.com' + path))
      expect(response.headers.get('x-middleware-next')).toBe('1')
    }
    const other = await middleware(new NextRequest('https://scholarcal.com/learner'))
    expect(other.headers.get('location')).toContain('/auth/signin')
  })

  it('registers the public help route once', () => {
    const source = readFileSync(new URL('./middleware.ts', import.meta.url), 'utf8')
    const paths = source.match(/const PUBLIC_PATHS = \[([\s\S]*?)\]/)?.[1]
    expect(paths?.match(/['"]\/help['"]/g)).toHaveLength(1)
  })

  // /world is the scroll-through landing page and /enterprise is the book-a-call
  // page — both are for logged-out visitors, so an auth redirect makes them
  // unreachable to exactly the audience they exist for.
  it.each(['/world', '/enterprise', '/help', '/help?ticket=SC-ABC123'])(
    'passes %s through without an authentication redirect',
    async (path) => {
      const response = await middleware(new NextRequest(`https://scholarcal.com${path}`))
      expect(response.status).toBe(200)
      expect(response.headers.get('location')).toBeNull()
      expect(response.headers.get('x-middleware-next')).toBe('1')
    },
  )

  // The scroll engine and its clips are fetched by the browser; if middleware
  // redirects them the world renders blank.
  it.each(['/vendor/scroll-world/scrub-engine.js', '/videos/world/dive1.mp4'])(
    'serves static asset %s without a redirect',
    async (path) => {
      const response = await middleware(new NextRequest(`https://scholarcal.com${path}`))
      expect(response.status).toBe(200)
      expect(response.headers.get('location')).toBeNull()
    },
  )

  it.each([
    '/icon.png',
    '/apple-icon.png',
    '/manifest.webmanifest',
    '/push-sw.js',
    '/icons/icon-192.png',
    '/images/brand/scholarcal-agent-orbit.png',
  ])('serves public brand asset %s without an auth redirect', async (path) => {
    const response = await middleware(new NextRequest(`https://scholarcal.com${path}`))
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('x-middleware-next')).toBe('1')
  })
})

describe('carrier-verified compliance surfaces', () => {
  // /sms is the A2P 10DLC Call-to-Action disclosure. A carrier reviewer loads
  // it with no account; a redirect to sign-in reads as an unverifiable CTA and
  // is how campaign registration was rejected with error 30909 (MESSAGE_FLOW).
  // /privacy and /terms are linked from it and get followed during the same
  // review. Publishing the page is not enough — it has to stay reachable.
  it.each(['/sms', '/privacy', '/terms'])(
    'passes %s through without an authentication redirect',
    async (path) => {
      const response = await middleware(new NextRequest(`https://scholarcal.com${path}`))
      expect(response.status).toBe(200)
      expect(response.headers.get('location')).toBeNull()
      expect(response.headers.get('x-middleware-next')).toBe('1')
    },
  )
})

describe('referral links', () => {
  // A "Join me on ScholarCal" link is opened by someone without an account. If
  // middleware redirected it to sign-in first, the code would never reach its
  // cookie and the friend who shared it would not be credited.
  it('TC-REF-16: passes /r/<code> through without an authentication redirect', async () => {
    const response = await middleware(new NextRequest('https://scholarcal.com/r/ABCDEFGH'))
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('x-middleware-next')).toBe('1')
  })
})

describe('desktop installer script (DSK-006)', () => {
  it('TC-DSK-SH-03: /install.sh is served to signed-out curl without a sign-in redirect', async () => {
    const response = await middleware(new NextRequest('https://scholarcal.com/install.sh'))
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('x-middleware-next')).toBe('1')
  })
})

describe('public blog (BLG-002)', () => {
  it.each(['/blog', '/blog/plan-finals-week', '/blog/rss.xml'])(
    'TC-BLG-002-05: passes %s through without an authentication redirect',
    async (path) => {
      const response = await middleware(new NextRequest(`https://scholarcal.com${path}`))
      expect(response.status).toBe(200)
      expect(response.headers.get('location')).toBeNull()
      expect(response.headers.get('x-middleware-next')).toBe('1')
    },
  )

  it('TC-BLG-002-05: does not open look-alike app paths', async () => {
    const response = await middleware(new NextRequest('https://scholarcal.com/blogging'))
    expect(response.headers.get('location')).toContain('/auth/signin')
  })
})
