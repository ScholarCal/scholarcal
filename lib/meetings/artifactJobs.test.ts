import { describe, expect, it, vi } from 'vitest'
import {
  claimMeetingArtifactJob,
  completeMeetingArtifactJob,
  failMeetingArtifactJob,
} from './artifactJobs'

describe('meeting artifact jobs', () => {
  it('creates a server-owned attempt token for a durable claim', async () => {
    const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
      data: {
        outcome: 'claimed',
        jobId: 'job-1',
        result: {},
        attemptCount: 1,
      },
      error: null,
      args,
    }))

    const claim = await claimMeetingArtifactJob({
      db: { rpc },
      userId: 'user-1',
      meetingId: 'meeting-1',
      artifactKey: 'summary',
    })

    expect(claim).toMatchObject({ outcome: 'claimed', jobId: 'job-1' })
    expect(claim.attemptToken).toMatch(/^[0-9a-f-]{36}$/)
    expect(rpc).toHaveBeenCalledWith('claim_meeting_artifact_job', {
      p_user_id: 'user-1',
      p_meeting_id: 'meeting-1',
      p_artifact_key: 'summary',
      p_attempt_token: claim.attemptToken,
    })
  })

  it('returns a completed artifact result without exposing another attempt token', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        outcome: 'succeeded',
        jobId: 'job-1',
        result: { created: 2 },
      },
      error: null,
    })

    await expect(claimMeetingArtifactJob({
      db: { rpc },
      userId: 'user-1',
      meetingId: 'meeting-1',
      artifactKey: 'follow_up_events',
    })).resolves.toMatchObject({
      outcome: 'succeeded',
      result: { created: 2 },
    })
  })

  it('settles completion and failure only with the owning attempt token', async () => {
    const completeRpc = vi.fn().mockResolvedValue({ data: { completed: true }, error: null })
    await completeMeetingArtifactJob({
      db: { rpc: completeRpc },
      userId: 'user-1',
      jobId: 'job-1',
      attemptToken: 'attempt-1',
      result: { count: 3 },
    })
    expect(completeRpc).toHaveBeenCalledWith('complete_meeting_artifact_job', {
      p_user_id: 'user-1',
      p_job_id: 'job-1',
      p_attempt_token: 'attempt-1',
      p_result: { count: 3 },
    })

    const failRpc = vi.fn().mockResolvedValue({ data: { failed: true }, error: null })
    await failMeetingArtifactJob({
      db: { rpc: failRpc },
      userId: 'user-1',
      jobId: 'job-1',
      attemptToken: 'attempt-1',
      reason: 'upstream failed',
    })
    expect(failRpc).toHaveBeenCalledWith('fail_meeting_artifact_job', {
      p_user_id: 'user-1',
      p_job_id: 'job-1',
      p_attempt_token: 'attempt-1',
      p_reason: 'upstream failed',
    })
  })

  it('fails closed when a stale request tries to settle a successor claim', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { completed: false, stale: true }, error: null })
    await expect(completeMeetingArtifactJob({
      db: { rpc },
      userId: 'user-1',
      jobId: 'job-1',
      attemptToken: 'stale-attempt',
    })).rejects.toThrow('MEETING_ARTIFACT_COMPLETE_STALE_CLAIM')
  })
})
