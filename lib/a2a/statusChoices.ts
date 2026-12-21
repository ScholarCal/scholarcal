import { z } from 'zod'

type Proposal = {
  id: string
  title: string
  status: string
  metadata: { targetEmail?: string; senderContactEmail?: string; pendingMove?: { sender: string }; conversationId?: string }
}

export const STATUS_INSTRUCTION = `
Only for a paired meeting status question, include a top-level negotiation_status object alongside the answer intent. Use the current message and conversation to set direction ("outgoing" for my proposal or move, "incoming" for theirs, "unknown" if unclear). Include exact title, peer email (peer), or negotiation ID (id) when known. Never invent identifiers.`

const selector = z.object({
  direction: z.enum(['outgoing', 'incoming', 'unknown']),
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1).optional(),
  peer: z.string().trim().min(1).optional(),
}).strict()

// Only a structured status turn reads proposals. No peer text goes into the prompt.
export async function statusResponse(db: any, userId: string, selection: unknown) {
  const parsed = selector.safeParse(selection)
  if (!parsed.success) return null
  const target = parsed.data
  let query = db.from('agent_booking_negotiations')
    .select('id,title,status,metadata').eq('owner_user_id', userId).eq('metadata->>protocol', 'a2a')
  if (target.id) query = query.eq('id', target.id)
  const { data, error } = await query.limit(101)
  if (error || !data) return { stage: 'answer', assistant_message: 'I could not check that proposal right now.' }
  const matches = (data as Proposal[]).filter(({ id, title, metadata }) => {
    const sender = metadata.pendingMove?.sender
    const outgoing = sender ? sender === id : !metadata.conversationId
    const peer = metadata.targetEmail ?? metadata.senderContactEmail
    return (target.direction === 'unknown' || outgoing === (target.direction === 'outgoing'))
      && (!target.title || title.toLowerCase() === target.title.toLowerCase())
      && (!target.peer || peer?.toLowerCase() === target.peer.toLowerCase())
  })
  if (matches.length !== 1 || data.length > 100) {
    return { stage: 'clarification', assistant_message: 'Which meeting do you mean? Please give its title or the other person\u2019s email.' }
  }
  const row = matches[0]
  const { id, title, status, metadata } = row
  const move = metadata.pendingMove
  const message = move
    ? move.sender === id ? 'Your event moved. Waiting for the other person to accept the new time.'
      : 'Review the proposed time change. Your original meeting stays confirmed until you accept.'
    : status === 'agreed' || status === 'finalized' ? 'Confirmed on both calendars.'
      : status === 'countered' ? 'A different time was proposed. Review the proposal card.'
        : status === 'proposed' ? 'Waiting for a response.' : `Proposal status is ${status}.`
  return { stage: 'negotiation_status', negotiationId: id, status, assistant_message: `${title}. ${message}` }
}
