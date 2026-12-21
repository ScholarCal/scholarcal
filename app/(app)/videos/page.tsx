import { notFound } from 'next/navigation'
import { VideoSummaryPanel } from '@/components/videos/VideoSummaryPanel'
import { isVideoSummariesEnabled } from '@/lib/videos/featureFlags'

export default function VideosPage() {
  // Hiding the sidebar entry alone would leave the page reachable by URL, by an
  // old bookmark, or by the goVideos shortcut — all of which would land on a
  // feature that cannot currently complete. See lib/videos/featureFlags.ts.
  if (!isVideoSummariesEnabled()) notFound()
  return <VideoSummaryPanel />
}
