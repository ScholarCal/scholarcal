import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import type { Database } from '@/types/supabase'

/**
 * Extension Auth Callback
 *
 * After the user signs in via the normal ScholarCal OAuth flow, they are
 * redirected here with `?extensionId=<chrome-extension-id>`. This page:
 *
 * 1. Reads the Supabase session from cookies (set during the normal callback)
 * 2. Renders a page that uses `chrome.runtime.sendMessage` to pass the tokens
 *    to the extension via `externally_connectable`
 * 3. Shows a "You can close this tab" confirmation
 *
 * Security: production extension IDs must be present in the server-side
 * SCHOLARCAL_CHROME_EXTENSION_IDS allowlist. Tokens are never put in URLs and
 * the response is non-cacheable, non-frameable, and protected by a tight CSP.
 */

function getSupabasePublicKey() {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
}

const EXTENSION_ID_PATTERN = /^[a-z]{32}$/

function configuredExtensionIds(): Set<string> {
  return new Set(
    (process.env.SCHOLARCAL_CHROME_EXTENSION_IDS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => EXTENSION_ID_PATTERN.test(value)),
  )
}

export function isAllowedExtensionId(extensionId: string | null, requestUrl: string): extensionId is string {
  if (!extensionId || !EXTENSION_ID_PATTERN.test(extensionId)) return false

  const hostname = new URL(requestUrl).hostname.toLowerCase()
  const isLocalDevelopment = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
  return isLocalDevelopment || configuredExtensionIds().has(extensionId)
}

/** JSON that cannot terminate an inline script, even through user metadata. */
export function serializeForInlineScript(value: unknown): string {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) return 'null'
  return serialized
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

function pageHeaders(status: number): ResponseInit {
  return {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      Pragma: 'no-cache',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const extensionId = searchParams.get('extensionId')

  if (!isAllowedExtensionId(extensionId, request.url)) {
    return new Response(renderErrorPage('This ScholarCal extension build is not authorized.'), pageHeaders(400))
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publicKey = getSupabasePublicKey()
  if (!supabaseUrl || !publicKey) {
    return new Response(renderErrorPage('ScholarCal authentication is not configured.'), pageHeaders(503))
  }

  const cookieStore = await cookies()
  const supabase = createServerClient<Database>(
    supabaseUrl,
    publicKey,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll() { /* read-only handoff page */ },
      },
    }
  )

  const [{ data: { user }, error: userError }, { data: { session }, error: sessionError }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.auth.getSession(),
  ])

  if (userError || sessionError || !user || !session || user.id !== session.user.id) {
    return new Response(
      renderErrorPage('Not signed in. Please sign in first, then try again.'),
      pageHeaders(401),
    )
  }

  // Render the handoff page
  return new Response(
    renderHandoffPage(extensionId, session.access_token, session.refresh_token, user, publicKey, supabaseUrl),
    pageHeaders(200),
  )
}

function renderHandoffPage(
  extensionId: string,
  accessToken: string,
  refreshToken: string,
  user: unknown,
  anonKey: string,
  supabaseUrl: string,
): string {
  // Inline the tokens in a script tag — this page is server-rendered and
  // immediately sends the tokens to the extension. The tokens are NOT in the
  // URL or any localStorage; they exist only in the page's JS scope.
  const userJson = serializeForInlineScript(user)

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ScholarCal — Extension Connected</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: #0a0a0f;
      color: #f0f0f5;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      -webkit-font-smoothing: antialiased;
    }
    .container {
      text-align: center;
      padding: 40px;
      max-width: 400px;
    }
    .icon {
      width: 64px;
      height: 64px;
      background: linear-gradient(135deg, #4a7dff, #8b5cf6);
      border-radius: 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 20px;
      box-shadow: 0 8px 32px rgba(74, 125, 255, 0.2);
    }
    .icon svg { color: #fff; }
    h1 {
      font-size: 20px;
      font-weight: 700;
      margin-bottom: 8px;
      letter-spacing: -0.3px;
    }
    p {
      font-size: 14px;
      color: #8b8b9e;
      line-height: 1.5;
    }
    .status {
      margin-top: 16px;
      font-size: 12px;
      color: #6b6b80;
    }
    .status.success { color: #10b981; }
    .status.error { color: #ef4444; }
    .spinner {
      width: 20px;
      height: 20px;
      border: 2px solid rgba(255,255,255,0.1);
      border-top-color: #4a7dff;
      border-radius: 50%;
      animation: spin 0.6s linear infinite;
      margin: 16px auto;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <div class="container">
    <div class="icon">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
        <polyline points="22 4 12 14.01 9 11.01"/>
      </svg>
    </div>
    <h1 id="title">Connecting extension...</h1>
    <p id="message">Sending your credentials to the ScholarCal extension.</p>
    <div class="spinner" id="spinner"></div>
    <div class="status" id="status"></div>
  </div>
  <script>
    (async () => {
      const extensionId = ${serializeForInlineScript(extensionId)};
      const payload = {
        type: 'SCHOLARCAL_AUTH',
        accessToken: ${serializeForInlineScript(accessToken)},
        refreshToken: ${serializeForInlineScript(refreshToken)},
        user: ${userJson},
        supabaseAnonKey: ${serializeForInlineScript(anonKey)},
        supabaseUrl: ${serializeForInlineScript(supabaseUrl)},
      };

      try {
        const response = await chrome.runtime.sendMessage(extensionId, payload);
        if (response?.success) {
          document.getElementById('title').textContent = 'Connected!';
          document.getElementById('message').textContent = 'Your ScholarCal extension is ready. Returning you to Canvas…';
          document.getElementById('spinner').style.display = 'none';
          document.getElementById('status').textContent = '✓ Extension authenticated successfully';
          document.getElementById('status').className = 'status success';
          setTimeout(() => window.close(), 900);
        } else {
          throw new Error(response?.error || 'Unknown error');
        }
      } catch (err) {
        document.getElementById('title').textContent = 'Connection failed';
        document.getElementById('message').textContent = 'Make sure the ScholarCal extension is installed and try again.';
        document.getElementById('spinner').style.display = 'none';
        document.getElementById('status').textContent = err.message || 'Could not reach the extension';
        document.getElementById('status').className = 'status error';
      }
    })();
  </script>
</body>
</html>`
}

function renderErrorPage(message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>ScholarCal — Error</title>
  <style>
    body {
      font-family: 'Inter', -apple-system, sans-serif;
      background: #0a0a0f;
      color: #f0f0f5;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      text-align: center;
    }
    p { font-size: 14px; color: #ef4444; }
  </style>
</head>
<body>
  <div>
    <h1>Error</h1>
    <p>${message}</p>
  </div>
</body>
</html>`
}
