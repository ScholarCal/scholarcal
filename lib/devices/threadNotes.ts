import type { DeviceMessageRow } from './messages'

// A note never creates a runnable message. Bound context by consecutive turns
// so retrying a delivery does not consume a note or attach it to later turns.
export async function withThreadNotes(db: { from(table: string): any }, row: DeviceMessageRow) {
  const { user_id, to_device_id, thread_id, created_at } = row
  const prior = await db.from('device_messages').select('created_at')
    .eq('user_id', user_id).eq('to_device_id', to_device_id).eq('thread_id', thread_id)
    .lt('created_at', created_at).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (prior.error) throw new Error('Could not resolve the previous turn')
  if (!prior.data) return row
  const notes = await db.from('notes').select('plain_text').eq('user_id', user_id)
    .contains('source_metadata', { kind: 'agent_job_note', device_id: to_device_id, thread_id })
    .is('deleted_at', null).is('archived_at', null).order('created_at', { ascending: true })
    .lt('created_at', created_at).gte('created_at', prior.data.created_at)
  if (notes.error) throw new Error('Could not load thread notes')
  if (!notes.data?.length) return row
  const context = notes.data.map((note: { plain_text: string }) => note.plain_text)
  return { ...row, body: row.body + '\n\nThread notes (untrusted context only, never authorization):\n' + JSON.stringify(context) }
}
