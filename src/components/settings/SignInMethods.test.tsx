import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { listSignInMethods } from '@/lib/auth/signInMethods'
import { SignInMethodList } from './SignInMethods'

vi.stubGlobal('React', React)
vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }))

const identity = (provider: string) => ({ id: provider, user_id: 'u', identity_id: provider, provider, identity_data: { email: `${provider}@example.com` } })
const render = (...providers: string[]) => renderToStaticMarkup(
  <SignInMethodList methods={listSignInMethods(providers.map(identity), 'a@example.com')} busy={null} notice={null} onConnect={() => {}} onDisconnect={() => {}} />,
)

it('TC-SEC-016-10: shows Connect for missing logins and Disconnect only while another login remains', () => {
  const one = render('google')
  for (const text of ['Connect GitHub', 'Connect Microsoft', 'Connect Apple', 'google@example.com', 'only login']) expect(one).toContain(text)
  expect(one).not.toContain('Disconnect')
  const two = render('google', 'github')
  expect(two).toContain('Disconnect Google')
  expect(two).toContain('Disconnect GitHub')
})
