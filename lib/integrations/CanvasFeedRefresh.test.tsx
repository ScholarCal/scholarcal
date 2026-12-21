import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { CanvasFeedRefresh } from './CanvasFeedRefresh'

it.each([{ last_error: 'ICAL_FETCH_FAILED:403' }, { consecutive_failures: 3 }])(
  'AST-044 offers link recovery without revealing a private URL or asking for credentials (%o)',
  (failure) => {
    const feed = {
      id: 'a',
      feed_url: 'https://canvas.fau.edu/private.ics',
      ...failure,
    }
    const html = renderToStaticMarkup(<CanvasFeedRefresh feed={feed} refresh={vi.fn()} />)
    expect(html).toContain('refresh failed')
    expect(html).toContain('Update link')
    expect(html).toContain('Refresh now')
    expect(html).not.toMatch(/private.ics|token|API key/i)
  }
)
