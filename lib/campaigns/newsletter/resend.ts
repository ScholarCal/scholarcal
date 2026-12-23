import { type compose, Rejected, sha } from './newsletter'

/** A single request. Only the ledger may authorize another recipient. */
export async function resendOnce(key: string, campaign: string, email: string,
  message: ReturnType<typeof compose>, request = fetch): Promise<string> {
  const response = await request('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json',
      'Idempotency-Key': sha(campaign + '/' + email) },
    body: JSON.stringify({ ...message, to: [email] }),
  })
  if (response.status >= 400 && response.status < 500 && response.status !== 408) throw new Rejected()
  if (!response.ok) throw Error('Unknown outcome')
  const { id } = await response.json()
  if (!id || typeof id !== 'string') throw Error('Missing Resend id')
  return id
}
