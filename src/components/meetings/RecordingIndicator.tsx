'use client'

/**
 * The pill that proves a recording is still running.
 *
 * Now that leaving /meetings no longer ends the capture, the user needs to be
 * able to tell that from anywhere — and, more importantly, to stop it from
 * anywhere. Without this, "your recording keeps going" is indistinguishable from
 * "your recording silently died", which is the failure mode this whole change
 * exists to remove.
 *
 * Rendered by the app shell rather than the navbar, because the navbar is
 * `hidden lg:block` and a lecture recorded on a phone needs the control most.
 * Hidden on the meetings surface itself, which has its own richer banner.
 */

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Mic, NotebookPen, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useOptionalRecording } from './RecordingProvider'

export function RecordingIndicator() {
  const recording = useOptionalRecording()
  const pathname = usePathname()

  if (!recording?.isRecording) return null
  if (pathname?.startsWith('/meetings')) return null

  const { snapshot, elapsedDisplay, working, stopRecording, activeNoteId } = recording
  // Already on the note being recorded into: the link would go nowhere useful.
  const onItsNote = pathname?.startsWith('/notes')
  const paused = snapshot.phase === 'paused'
  const needsRetry = snapshot.phase === 'needs_retry'

  return (
    // Left padding on small screens keeps the pill clear of the floating
    // navigation button the shell puts at bottom-left on mobile.
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center pl-20 pr-4 safe-bottom md:px-4">
      <div
        className="pointer-events-auto flex items-center gap-3 rounded-full border border-red-200 bg-red-50 py-2 pl-3 pr-2 shadow-lg dark:border-red-900 dark:bg-red-950/90"
        role="status"
        aria-live="polite"
      >
        <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
          {!paused && !needsRetry && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
          )}
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
        </span>

        <Link
          href="/meetings"
          className="flex items-center gap-2 rounded-md text-sm font-medium text-red-800 outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-red-200"
        >
          <span>
            {needsRetry ? 'Recording needs saving' : paused ? 'Paused' : 'Recording'}
          </span>
          <span className="font-mono text-xs tabular-nums text-red-600 dark:text-red-400">
            {elapsedDisplay}
          </span>

          {!paused && !needsRetry && (
            <span className="flex h-4 items-end gap-0.5" aria-hidden="true">
              {[0.3, 0.6, 1, 0.7, 0.4].map((scale, index) => (
                <span
                  key={index}
                  className="w-0.5 rounded-full transition-all duration-100"
                  style={{
                    height: `${Math.max(3, (snapshot.micLevel * scale * 16) / 100)}px`,
                    backgroundColor: snapshot.micLevel > 10 ? '#22c55e' : '#d1d5db',
                  }}
                />
              ))}
            </span>
          )}

          <Mic className="h-3.5 w-3.5 opacity-60" />
          <span className="sr-only">Return to the recording</span>
        </Link>

        {activeNoteId && !onItsNote && (
          <Button asChild type="button" size="sm" variant="ghost" className="h-7 rounded-full px-2">
            <Link href={`/notes?id=${activeNoteId}`}>
              <NotebookPen className="h-3.5 w-3.5" />
              <span className="sr-only">Take notes on this meeting</span>
            </Link>
          </Button>
        )}

        <Button
          type="button"
          size="sm"
          variant="destructive"
          className="h-7 rounded-full px-3"
          disabled={working}
          onClick={() => void stopRecording()}
        >
          <Square className="mr-1 h-3 w-3" />
          {working ? 'Stopping…' : needsRetry ? 'Retry save' : 'Stop'}
        </Button>
      </div>
    </div>
  )
}
