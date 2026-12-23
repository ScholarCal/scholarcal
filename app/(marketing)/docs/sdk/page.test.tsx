import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import SdkDocsPage from './page'

// These server components rely on the automatic JSX runtime, which Vitest doesn't apply here.
vi.stubGlobal('React', React)

describe('TRM-010: honest install docs', () => {
  it('says the SDKs are not published before showing an install command', () => {
    const html = renderToStaticMarkup(<SdkDocsPage />)
    const notice = html.indexOf('These SDKs aren’t published yet.')
    expect(notice).toBeGreaterThan(-1)
    expect(notice).toBeLessThan(html.indexOf('npm install @scholarcal/sdk'))
    expect(html).toContain('href="/docs/api"')
  })
})
