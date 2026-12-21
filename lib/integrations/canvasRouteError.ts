import { NextResponse } from 'next/server'

export function canvasRouteError(error: unknown) {
  const detail = error instanceof Error ? error.message : ''
  if (detail === 'CANVAS_AUTH_EXPIRED' || detail === 'CANVAS_API_ERROR:403') {
    return NextResponse.json({ error: 'Your Canvas connection needs to be renewed in Settings → Integrations.', code: 'CANVAS_RECONNECT_REQUIRED' }, { status: 401 })
  }
  return NextResponse.json({ error: 'Canvas could not be reached. Please retry from Settings → Integrations, or use your Canvas calendar feed.', code: 'CANVAS_UPSTREAM_UNAVAILABLE' }, { status: 502 })
}
