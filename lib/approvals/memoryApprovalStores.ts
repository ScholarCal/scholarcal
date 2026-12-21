/** In-memory ports for ApprovalDesk tests (no Supabase). */
import { ApprovalDesk, type ApprovalRow, type PublicApproval } from './approvals'

export function memoryApprovalDesk(machines: Array<{ id: string; user_id: string; name: string }> = []) {
  const approvals: ApprovalRow[] = []
  const asked: Array<{ approval: PublicApproval; userId: string }> = []
  const ended: Array<{ userId: string; id: string }> = []
  let n = 0
  const uuid = () => `aaaaaaaa-0000-4000-8000-${String(++n).padStart(12, '0')}`
  const desk = new ApprovalDesk({
    randomId: () => `bbbbbbbb-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    machines: { async listActive(userId) { return machines.filter((m) => m.user_id === userId) } },
    notifier: { async asked(approval, userId) { asked.push({ approval, userId }) } },
    activities: { async ended(userId, id) { ended.push({ userId, id }) } },
    approvals: {
      async findByRequestId(userId, requestId) { return approvals.find((a) => a.user_id === userId && a.request_id === requestId) ?? null },
      async findById(userId, id) { return approvals.find((a) => a.user_id === userId && a.id === id) ?? null },
      async countSince(userId, since) { return approvals.filter((a) => a.user_id === userId && a.created_at >= since).length },
      async insert(row) {
        const approval = { ...row, id: uuid(), decided_via: null, decided_at: null }
        approvals.push(approval)
        return { ...approval }
      },
      async listPending(userId, now) {
        return approvals.filter((a) => a.user_id === userId && a.status === 'pending' && a.expires_at > now)
          .sort((a, b) => a.created_at.localeCompare(b.created_at)).map((a) => ({ ...a }))
      },
      async decide(userId, id, now, patch) {
        const approval = approvals.find((a) => a.user_id === userId && a.id === id && a.status === 'pending' && a.expires_at > now)
        if (!approval) return null
        Object.assign(approval, patch)
        return { ...approval }
      },
    },
  })
  return { desk, approvals, asked, ended }
}
