'use client'

import { useEffect, useState } from 'react'
import { Check, Copy, Loader2, Share2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const SHARE_TEXT = 'Join me on ScholarCal. It keeps my classes, deadlines, and plans in one calendar, and its assistant schedules things for me.'

/**
 * A personal "Join me on ScholarCal" link to send to friends. Was the intro's
 * last step; now opened from the Getting started checklist. Copying or
 * sharing it ticks the checklist item.
 */
export function InviteLinkPanel({ onShared }: { onShared?: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [joinedCount, setJoinedCount] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  useEffect(() => {
    let cancelled = false
    fetch('/api/referrals/me', { credentials: 'include' })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (cancelled) return
        if (res.ok && typeof body.url === 'string') {
          setUrl(body.url)
          setJoinedCount(typeof body.joined_count === 'number' ? body.joined_count : 0)
        }
        else setError(body.error ?? 'Could not load your invite link right now.')
      })
      .catch(() => { if (!cancelled) setError('Could not load your invite link right now.') })
    return () => { cancelled = true }
  }, [])

  const copy = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(`${SHARE_TEXT} ${url}`)
      setCopied(true)
      onShared?.()
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard blocked: the field is selectable as a fallback.
    }
  }

  const share = async () => {
    if (!url) return
    try {
      await navigator.share({ title: 'Join me on ScholarCal', text: SHARE_TEXT, url })
      onShared?.()
    } catch {
      // Dismissed the share sheet. Nothing to do.
    }
  }

  return (
    <div className="text-sm">
      {url ? (
        <>
          <div className="flex gap-2">
            <Input
              readOnly
              value={url}
              aria-label="Your invite link"
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button variant="outline" size="icon" className="shrink-0" onClick={() => void copy()} aria-label="Copy invite link">
              {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
          {canShare && (
            <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => void share()}>
              <Share2 className="mr-1.5 h-3.5 w-3.5" /> Share &ldquo;Join me on ScholarCal&rdquo;
            </Button>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            {joinedCount > 0
              ? `${joinedCount} ${joinedCount === 1 ? 'friend has' : 'friends have'} joined through your link.`
              : 'Anyone who signs up from this link is counted as joining through you.'}
          </p>
        </>
      ) : error ? (
        <p className="text-sm text-muted-foreground">{error}</p>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Making your link…
        </p>
      )}
    </div>
  )
}
