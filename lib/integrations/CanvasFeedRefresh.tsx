'use client'

import React, { useState } from 'react'
import { feedFailed, type CanvasFeedSummary } from './canvasFeedLinks'

export function CanvasFeedRefresh({
  feed,
  refresh,
  disabled,
  mobile,
}: {
  feed: CanvasFeedSummary
  refresh: (path: string, body: { url?: string }) => Promise<unknown>
  disabled?: boolean
  mobile?: boolean
}) {
  const [link, setLink] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<'failed' | 'done' | null>(null)
  const failed = status ? status === 'failed' : feedFailed(feed)
  const button = mobile ? 'button compact secondary' : 'rounded-md border px-3 py-1 text-xs'
  async function run() {
    setBusy(true)
    try {
      await refresh(`/api/calendar/subscriptions/${feed.id}/sync`, link === null ? {} : { url: link.trim() })
      setLink(null)
      setStatus('done')
    } catch {
      setStatus('failed')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 text-sm">
      {failed ? (
        <p role="alert">Canvas refresh failed. Check your Calendar Feed link.</p>
      ) : (
        <p role="status">
          {status === 'done'
            ? 'Canvas calendar refreshed.'
            : feed.last_synced_at
            ? 'Last synced ' + new Date(feed.last_synced_at).toLocaleString()
            : 'No confirmed sync yet.'}
        </p>
      )}
      {link !== null && (
        <input
          aria-label="New Canvas calendar link"
          type="url"
          autoComplete="off"
          className="w-full rounded-md border bg-transparent p-2"
          placeholder="Paste Canvas Calendar Feed link"
          disabled={busy}
          value={link}
          onChange={(event) => setLink(event.target.value)}
        />
      )}
      <button
        type="button"
        className={button}
        disabled={busy || disabled}
        onClick={() => setLink(link === null ? '' : null)}
      >
        {link === null ? 'Update link' : 'Cancel'}
      </button>{' '}
      <button
        type="button"
        className={button}
        disabled={busy || disabled || (link !== null && !link.trim())}
        onClick={() => void run()}
      >
        {busy ? 'Refreshing…' : 'Refresh now'}
      </button>
    </div>
  )
}

export async function refreshWebFeed(path: string, body: { url?: string }) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error('Refresh failed')
}
