export type DraftRevisionState = {
  currentRevision?: number
  title: string
  courseName: string
  tags: string[]
  content: unknown
  pendingSave?: {
    revision: number
    snapshot: {
      title: string
      courseName: string
      tags: string[]
      content: unknown
    }
  }
}

function sameSnapshot(left: DraftRevisionState, right: NonNullable<DraftRevisionState['pendingSave']>['snapshot']): boolean {
  return left.title === right.title
    && left.courseName === right.courseName
    && JSON.stringify(left.tags) === JSON.stringify(right.tags)
    && JSON.stringify(left.content) === JSON.stringify(right.content)
}

/**
 * Preserve edits made after an in-flight save was created. Older native drafts
 * did not store a current revision, so infer one from the two persisted
 * snapshots instead of treating the pending request as the newest local work.
 */
export function inferDraftCurrentRevision(value: DraftRevisionState): number {
  const pendingRevision = value.pendingSave?.revision ?? 0
  const storedRevision = Number.isInteger(value.currentRevision) && Number(value.currentRevision) > 0
    ? Number(value.currentRevision)
    : 0
  const hasNewerSnapshot = Boolean(value.pendingSave && !sameSnapshot(value, value.pendingSave.snapshot))
  return Math.max(1, storedRevision, pendingRevision + (hasNewerSnapshot ? 1 : 0))
}
