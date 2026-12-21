import { createReleaseFeed } from '@/lib/desktop/releaseFeed'
import { resolveShellRelease } from '@/lib/desktop/shellVersion'

export const dynamic = 'force-dynamic'

let feed: ReturnType<typeof createReleaseFeed> | undefined

/** DSK-002: electron-updater generic feed backed by GitHub Releases (see lib/desktop/releaseFeed.ts). */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  feed ??= createReleaseFeed()
  const { file } = await params
  // Next has already decoded the segment; classifyFeedFile rejects anything odd.
  return feed.serve(file, resolveShellRelease().latest)
}
