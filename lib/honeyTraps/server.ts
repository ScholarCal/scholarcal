import { isIP } from 'node:net'
import { after } from 'next/server'
import { verifyHoneyTrap } from './sdk'

export function trapConfig() {
  const site = process.env.XYNPRIZE_FORM_SITE_ID?.trim()
  const secret = process.env.XYNPRIZE_FORM_SECRET?.trim()
  return site && secret ? { site, secret } : null
}

type FormPath = '/contact' | '/help' | '/enterprise' | '/book' | '/chat'

// Never inspect the body, URL, cookies or referrer. Even a trap filled with
// personal data becomes a single bit before it leaves the browser.
export function watchForm(request: Request, path: FormPath) {
  try {
    const config = trapConfig()
    if (!config) return
    const { secret, site } = config
    const ip = request.headers.get('x-real-ip')?.trim()
    if (!ip || !isIP(ip) || ip.includes('%')) return

    const raw = request.headers.get('x-form-token') ?? ''
    const payload = Buffer.from(raw.slice(0, 120).split('.')[0], 'base64url').toString()
    const token = /^[\w-]{1,120}\.[\w-]{43}$/.test(raw) &&
      payload.startsWith(site + '|') && /^\d{13}\|[\w-]{22}$/.test(payload.slice(site.length + 1))
      ? raw : undefined
    const agent = request.headers.get('user-agent')
    const userAgent = agent && !/@|%40/i.test(agent) ? agent.slice(0, 256) : undefined
    const trapValue = request.headers.get('x-form-marker') === '1' ? '1' : ''
    after(async () => {
      try {
        await verifyHoneyTrap(secret, { ip, path, token, userAgent, trapValue })
      } catch {
        // SDK configuration and HTTP errors are observational only.
      }
    })
  } catch {
    // A missing response lifecycle must never affect an otherwise valid POST.
  }
}
