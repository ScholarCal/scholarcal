import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// Each app ships its own markup, so none of them inherit ™ from BrandLogo.
it.each([
  'mobile/src/components/SignIn.tsx',
  'mobile/src/screens/SettingsScreen.tsx',
  'app/auth/signin/page.tsx',
  'src/components/Sidebar.tsx',
  'extension/popup/popup.html',
  'extension/sidepanel/index.html',
  'companion/reconnect.html',
])('TC-BRD-TM-03: %s carries ™ on the ScholarCal name and never claims ®', (path) => {
  const source = readFileSync(path, 'utf8')
  expect(source).toMatch(/ScholarCal(<sup aria-hidden="true"[^>]*>)?™/)
  expect(source).not.toContain('®')
})
