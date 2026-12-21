import { Metadata } from 'next'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{ code: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return {
    title: 'Join ScholarCal',
    description: 'Someone wants to connect with you on ScholarCal — the AI calendar for students.',
    openGraph: {
      title: 'Join me on ScholarCal',
      description: 'Tap to pair calendars and agents.',
      type: 'website',
    },
  }
}

/**
 * Universal link landing page for pairing codes.
 *
 * When someone without the app taps a pairing link, this page:
 * 1. Validates the code is still alive.
 * 2. Shows a branded "Get ScholarCal" page with App Store / website buttons.
 * 3. If the app IS installed, iOS/Android universal links will intercept the
 *    navigation and open the app directly — this page is the fallback.
 *
 * The page uses standard HTML and inline styles (no Tailwind) because it may
 * be rendered outside the mobile app's Vite build.
 */
export default async function PairLandingPage({ params }: Props) {
  const { code } = await params

  // Validate the code exists and hasn't expired
  const admin = createAdminClient()
  const { data: token } = await (admin as any)
    .from('contact_pairing_tokens')
    .select('id, expires_at, redeemed_by')
    .eq('code', code)
    .maybeSingle()

  const expired = !token || new Date(token.expires_at) < new Date()
  const used = !!token?.redeemed_by

  const appStoreUrl = 'https://apps.apple.com/app/scholarcal/id6790901821'
  const playStoreUrl = 'https://play.google.com/store/apps/details?id=com.scholarcal.app'
  const webAppUrl = `https://scholarcal.com/pair/${code}`

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="apple-itunes-app" content={`app-id=6790901821, app-argument=scholarcal://pair/${code}`} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap" rel="stylesheet" />
      </head>
      <body style={{
        margin: 0,
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: 'Inter, -apple-system, sans-serif',
        background: 'linear-gradient(145deg, #070b14, #0f1628)',
        color: '#f5f7fb',
      }}>
        <div style={{
          maxWidth: '420px',
          width: '100%',
          padding: '2.5rem 1.5rem',
          textAlign: 'center',
        }}>
          {/* Logo / Brand */}
          <div style={{
            width: '64px',
            height: '64px',
            margin: '0 auto 1.5rem',
            borderRadius: '16px',
            background: 'linear-gradient(135deg, #6f8cff, #9a7cff)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '1.8rem',
            fontWeight: 800,
            boxShadow: '0 8px 32px rgba(111, 140, 255, 0.3)',
          }}>
            S
          </div>

          {expired || used ? (
            <>
              <h1 style={{
                fontSize: '1.6rem',
                fontWeight: 800,
                letterSpacing: '-0.03em',
                marginBottom: '0.5rem',
              }}>
                {used ? 'Link Already Used' : 'Link Expired'}
              </h1>
              <p style={{
                color: '#94a3b8',
                fontSize: '0.95rem',
                lineHeight: 1.5,
                marginBottom: '2rem',
              }}>
                {used
                  ? 'This pairing link has already been redeemed. Ask your friend to share a new one.'
                  : 'This pairing link has expired. Ask your friend to share a new one from ScholarCal.'}
              </p>
            </>
          ) : (
            <>
              <h1 style={{
                fontSize: '1.6rem',
                fontWeight: 800,
                letterSpacing: '-0.03em',
                marginBottom: '0.5rem',
              }}>
                Someone wants to connect
              </h1>
              <p style={{
                color: '#94a3b8',
                fontSize: '0.95rem',
                lineHeight: 1.5,
                marginBottom: '2rem',
              }}>
                Tap below to pair calendars and AI agents on ScholarCal — the smart calendar for students.
              </p>
            </>
          )}

          {/* App Store buttons */}
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
          }}>
            <a
              href={appStoreUrl}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                padding: '0.85rem 1.2rem',
                borderRadius: '0.85rem',
                background: 'linear-gradient(135deg, rgba(111, 140, 255, 0.6), rgba(154, 124, 255, 0.6))',
                color: 'white',
                textDecoration: 'none',
                fontWeight: 700,
                fontSize: '0.95rem',
                border: '1px solid rgba(255, 255, 255, 0.16)',
                boxShadow: '0 4px 16px rgba(111, 140, 255, 0.25)',
              }}
            >
              Get ScholarCal for iPhone
            </a>

            <a
              href={playStoreUrl}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                padding: '0.85rem 1.2rem',
                borderRadius: '0.85rem',
                background: 'rgba(255, 255, 255, 0.06)',
                color: '#e2e8f0',
                textDecoration: 'none',
                fontWeight: 600,
                fontSize: '0.95rem',
                border: '1px solid rgba(255, 255, 255, 0.1)',
              }}
            >
              Get ScholarCal for Android
            </a>

            {!expired && !used && (
              <a
                href={webAppUrl}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.5rem',
                  padding: '0.75rem 1.2rem',
                  borderRadius: '0.85rem',
                  background: 'none',
                  color: '#94a3b8',
                  textDecoration: 'none',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                }}
              >
                Open in browser →
              </a>
            )}
          </div>

          <p style={{
            color: '#64748b',
            fontSize: '0.75rem',
            marginTop: '2rem',
            lineHeight: 1.4,
          }}>
            ScholarCal syncs your school calendar, notes, and meetings in one place.
          </p>
        </div>
      </body>
    </html>
  )
}
