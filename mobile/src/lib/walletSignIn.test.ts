/** TC-WAL-003-07  a wallet link waits until ScholarCal is active, since iOS drops links opened while inactive */
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@capacitor/app', () => ({ App: { getState: async () => ({ isActive: true }) } }))
vi.mock('./auth', () => ({ supabase: { auth: {} } }))

afterEach(() => vi.unstubAllGlobals())

it('TC-WAL-003-07: opens the wallet link only once the app is active', async () => {
  const { openWalletApp } = await import('./walletSignIn')
  const location = { href: 'capacitor://localhost/' }
  vi.stubGlobal('window', { location })
  let checks = 0
  const opening = openWalletApp('https://phantom.app/ul/v1/signMessage?x=1', async () => ++checks >= 3)
  expect(location.href).toBe('capacitor://localhost/')
  await opening
  expect(checks).toBe(3)
  expect(location.href).toBe('https://phantom.app/ul/v1/signMessage?x=1')
})
