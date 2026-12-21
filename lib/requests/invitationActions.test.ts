import { describe, expect, it, vi } from 'vitest'
import { InvitationActions, invitationTime } from './invitationActions'
import type { PendingRequest } from './pendingRequests'
const invite: PendingRequest = { id:'request-1', kind:'meeting', title:'FaceTime', from:'Storm', subtitle:'', acceptRef:{ a2aRequestId:'request-1', negotiationId:'negotiation-1', candidateId:'slot-1', localAgentId:'did:local' }, proposedTimes:[{id:'slot-1',start:'2026-09-23T20:00:00Z',end:'2026-09-23T21:00:00Z'}] }
describe('authoritative invitation actions', () => {
  it('sends the stored negotiation and selected candidate rather than inferred chat parameters', async () => {
    const request = vi.fn().mockResolvedValue({success:true}); await new InvitationActions(request).respond(invite,'accept')
    expect(request).toHaveBeenCalledWith('/api/agent-bookings/negotiations/negotiation-1/respond',expect.objectContaining({method:'POST',body:JSON.stringify({decision:'accept',candidateId:'slot-1'})}))
  })
  it('rejects invented or unavailable candidates before sending', async () => {
    const request=vi.fn();await expect(new InvitationActions(request).respond(invite,'accept','unknown')).rejects.toThrow('Choose');expect(request).not.toHaveBeenCalled()
  })
  it('propagates failed responses, retaining a retryable card', async () => {
    await expect(new InvitationActions(vi.fn().mockResolvedValue({success:false,error:'Already resolved'})).respond(invite,'decline')).rejects.toThrow('Already resolved')
  })
  it('declines even when no proposed slot is free', async () => {
    const request=vi.fn().mockResolvedValue({});await new InvitationActions(request).respond({...invite,proposedTimes:[]},'decline');expect(request).toHaveBeenCalled()
  })
  it('shows a concrete date and timezone for the selected time', () => {expect(invitationTime(invite)).toMatch(/Sep.*23/);expect(invitationTime(invite)).toMatch(/UTC|GMT|EDT/)} )
})
