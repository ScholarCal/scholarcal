import { afterEach, describe, expect, it } from 'vitest'
import { canvasAuthorizeUrl } from './canvasOAuth'

const originalClientId = process.env.CANVAS_OAUTH_CLIENT_ID
const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL

afterEach(() => {
  if (originalClientId === undefined) delete process.env.CANVAS_OAUTH_CLIENT_ID
  else process.env.CANVAS_OAUTH_CLIENT_ID = originalClientId
  if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
  else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl
})

describe('Canvas OAuth authorization', () => {
  it('requests the read scope used by assignment synchronization', () => {
    process.env.CANVAS_OAUTH_CLIENT_ID = 'canvas-client'
    process.env.NEXT_PUBLIC_APP_URL = 'https://scholarcal.com'

    const url = new URL(canvasAuthorizeUrl('school.instructure.com', 'signed-state'))
    const scopes = url.searchParams.get('scope')?.split(' ') ?? []

    expect(scopes).toContain('url:GET|/api/v1/courses/:course_id/assignments')
    expect(scopes).toContain('url:GET|/api/v1/calendar_events')
  })
})
