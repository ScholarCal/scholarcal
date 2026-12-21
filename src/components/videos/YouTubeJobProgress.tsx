'use client'

import React from 'react'
import { Loader2 } from 'lucide-react'
import {
  describeJobItems,
  describeJobProgress,
  type VideoSummaryJob,
  type VideoSummaryJobItem,
} from '@/lib/videos/summaryJob'

/**
 * A queued video/playlist job: one status line plus per-video progress, with
 * the server's reason under each failed video (MTG-019). Used by the Meetings
 * start area and the /videos page.
 */
export function YouTubeJobProgress({
  job,
  jobItems,
  running,
}: {
  job: VideoSummaryJob
  jobItems: readonly VideoSummaryJobItem[]
  running: boolean
}) {
  const itemProgress = describeJobItems(jobItems)
  return (
    <div className="space-y-2 rounded-md border bg-muted/30 p-3 text-xs" role="status">
      <div className="flex items-center gap-2">
        {running && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
        <span className="text-muted-foreground">{describeJobProgress(job)}</span>
        {job.last_error && (
          <span className="text-destructive">· {job.last_error}</span>
        )}
      </div>
      {itemProgress.length > 0 && (
        <ul className="space-y-1.5 border-t pt-2" aria-label="Per-video progress">
          {itemProgress.map((item) => (
            <li key={item.key} className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2">
                {item.state === 'processing' && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
                <span className="min-w-0 flex-1 truncate" title={item.title}>{item.title}</span>
                <span
                  className={
                    item.state === 'failed'
                      ? 'shrink-0 text-destructive'
                      : item.state === 'completed'
                        ? 'shrink-0 text-foreground'
                        : 'shrink-0 text-muted-foreground'
                  }
                >
                  {item.label}
                </span>
              </div>
              {item.reason && (
                <p className="pl-0 text-destructive">{item.reason}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
