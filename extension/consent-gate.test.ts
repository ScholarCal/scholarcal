import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

function extensionSource(relativePath: string) {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

describe('extension first-run consent gate', () => {
  it('checks consent before the Canvas adapter touches the page', () => {
    const source = extensionSource('./content-scripts/canvas.js')
    const statusCheck = source.indexOf("sendMessage({ type: 'GET_CONSENT_STATUS' })")
    const pageMarker = source.indexOf('window.__scholarcal_canvas_injected')
    const observer = source.indexOf('new MutationObserver')

    expect(statusCheck).toBeGreaterThan(-1)
    expect(pageMarker).toBeGreaterThan(statusCheck)
    expect(observer).toBeGreaterThan(pageMarker)
    expect(source).toContain("message?.type !== 'CONSENT_CHANGED'")
  })

  it('denies unconsented messages before automatic workspace routing', () => {
    const source = extensionSource('./background.js')
    const handler = source.slice(source.indexOf('async function handleMessage'))
    const consentDecision = handler.indexOf('const consented = await hasGrantedPrivacyConsent()')
    const workspaceRouting = handler.indexOf('const workspaceResult = await handleWorkspaceMessage')

    expect(consentDecision).toBeGreaterThan(-1)
    expect(workspaceRouting).toBeGreaterThan(consentDecision)
    expect(handler.slice(consentDecision, workspaceRouting)).toContain('privacyConsentRequiredResponse()')
  })

  it('shows the complete disclosure and an explicit affirmative action in both entry points', () => {
    for (const path of ['./popup/popup.html', './sidepanel/index.html']) {
      const html = extensionSource(path)
      expect(html).toContain('Your ScholarCal account, calendar, notes, and study data are exchanged with ScholarCal')
      expect(html).toContain('Assignment details are sent to ScholarCal only when you choose a ScholarCal quick action.')
      expect(html).toContain('audio is captured and uploaded to ScholarCal only after you start the recorder.')
      expect(html).toContain('https://scholarcal.com/privacy#browser-extension')
      expect(html).toContain('Agree &amp; continue')
    }
  })

  it('uses trusted local extension storage for a versioned consent record', () => {
    const manifest = JSON.parse(extensionSource('./manifest.json')) as { permissions?: string[] }
    const background = extensionSource('./background.js')

    expect(manifest.permissions).toContain('storage')
    expect(background).toContain("setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })")
    expect(background).toContain('[PRIVACY_CONSENT_STORAGE_KEY]: record')
  })
})
