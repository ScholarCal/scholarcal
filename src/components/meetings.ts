export type MeetingStatus = 'recording' | 'processing' | 'completed' | 'failed' | string

export function getMeetingStatusBadge(status: MeetingStatus): { label: string; variant: string } {
  switch (status) {
    case 'recording':
      return { label: 'Recording', variant: 'destructive' }
    case 'processing':
      return { label: 'Processing', variant: 'secondary' }
    case 'completed':
      return { label: 'Completed', variant: 'default' }
    case 'failed':
      return { label: 'Failed', variant: 'outline' }
    default:
      return { label: 'Unknown', variant: 'outline' }
  }
}

export function getVisibleMeetingSections(input: {
  summary?: string | null
  recommendations?: Array<unknown> | null
  actionItems?: Array<unknown> | null
}) {
  return {
    summary: Boolean(input.summary && input.summary.trim().length > 0),
    recommendations: Boolean(input.recommendations && input.recommendations.length > 0),
    actionItems: Boolean(input.actionItems && input.actionItems.length > 0),
  }
}

export function isMeetingsFeatureEnabled(value?: string | null): boolean {
  if (!value) return false
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}
