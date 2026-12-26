import React, { useState } from 'react'
import { displayAmount, type Reward } from '../../../lib/contracts/settlement/reward'
import { siteDocument } from '../../../lib/contracts/site'
import { decodeOrder } from '../../../lib/contracts/quote'
import { PrintDetails } from './PrintDetails'
import { QuoteDetails, QuoteForm } from './PrintQuote'

export function ReportBody({ kind, body }: { kind: string; body: string }) {
  const html = kind === 'deliver' ? siteDocument(body) : null
  if (!html) return <bdi>{body}</bdi>
  function download() {
    if (!html) return
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'index.html'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <>
      <iframe
        title="Website preview"
        sandbox=""
        srcDoc={html}
        style={{ width: '100%', height: 'min(55vh, 520px)', border: 0, borderRadius: 12 }}
      />
      <button type="button" onClick={download}>
        Download index.html
      </button>
    </>
  )
}

export type Terms = {
  task: string
  deliverable: string
  return_method: 'link' | 'report_text'
  reply: string | null
  expiry: string
  deadline: string | null
  reward_credits: number | null
  reward?: Reward
  limits: Record<'no_spending' | 'no_sending_mail' | 'no_deleting' | 'ask_before_out_of_scope', boolean>
}
export type Detail = {
  id: string
  revision: number
  current_version: number
  contract_request_id: string
  state: string
  sender_user_id: string
  recipient_user_id: string
  recipient_has_machine?: boolean
  settlement?: 'ready' | 'disabled' | 'wallets_required'
  versions: Array<{ author_user_id: string; terms: Terms; terms_hash: string; conversation_label?: string }>
  events: Array<{ revision: number; kind: string; body?: string; actor_user_id?: string; created_at: string }>
}
export type Write = (path: string, body: Record<string, unknown>) => Promise<void>
const names = {
  no_spending: 'No spending',
  no_sending_mail: 'No sending mail',
  no_deleting: 'No deleting',
  ask_before_out_of_scope: 'Ask before going outside scope',
}
const keys = Object.keys(names) as Array<keyof typeof names>
const format = (value: string | null) => (value ? new Date(value).toLocaleString() : 'None')
function local(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export function turn(c: Detail, user: string) {
  if (c.state === 'draft' && c.sender_user_id === user) return 'publish'
  if (c.state === 'delivered' && c.sender_user_id === user) return 'confirm'
  if (
    ['offered', 'countered'].includes(c.state) &&
    c.versions[c.current_version - 1].author_user_id !== user &&
    [c.sender_user_id, c.recipient_user_id].includes(user)
  )
    return 'answer'
  return null
}

export function ContractDetail({
  c,
  user,
  write,
  busy,
  children,
}: {
  children?: React.ReactNode
  c: Detail
  user: string
  write: Write
  busy: boolean
}) {
  const current = c.versions[c.current_version - 1],
    t = current.terms,
    previous = c.versions[c.current_version - 2]?.terms
  const [edit, setEdit] = useState<Terms | null>(null)
  const [mode, setMode] = useState<'cancel' | 'question' | 'quote' | null>(null)
  const [note, setNote] = useState('')
  const action = turn(c, user)
  const blocked = !!t.reward && c.settlement !== 'ready'
  const print = decodeOrder(t.deliverable)
  const quotable = !!print && action === 'answer' && user === c.recipient_user_id
  const post = (path: string, fields: Record<string, unknown>) =>
    void write('/api/contracts' + (path ? '/' + c.id + '/' + path : ''), {
      contract_request_id: crypto.randomUUID(),
      revision: c.revision,
      ...fields,
    })
  const changed = (key: keyof Terms) => previous && JSON.stringify(previous[key]) !== JSON.stringify(t[key])
  return (
    <fieldset disabled={busy} className="contract-detail">
      <p>
        Version {c.current_version} · {c.state.replaceAll('_', ' ')}{' '}
        {current.conversation_label && ' · ' + current.conversation_label}
      </p>
      <h3>
        <bdi>{t.task}</bdi>
      </h3>
      <p>
        Return {t.return_method === 'link' ? 'a link' : 'a report'}
        {!print && (
          <>
            {' '}
            · <bdi>{t.deliverable}</bdi>
          </>
        )}
      </p>
      {print && <PrintDetails key={print.spec.sha256 + print.spec.scale} spec={print.spec} />}
      {print?.quote && <QuoteDetails quote={print.quote} />}
      {quotable && !print?.quote && (
        <p>No price yet. Send a quote for your contact to approve, or accept without one.</p>
      )}
      <p>
        Due {format(t.deadline)} · Offer expires {format(t.expiry)}
      </p>
      {t.reward && (
        <section aria-label="Testnet reward">
          <strong>{displayAmount(t.reward.amount)} USDC (Base Sepolia test)</strong>
          <p>TESTNET · no real value. Wallet addresses, amounts and hashes become public. Use test ETH for gas.</p>
          {action === 'answer' && (
            <p role="status">
              {blocked && c.settlement !== 'wallets_required'
                ? 'Testnet settlement is unavailable for this offer.'
                : 'Both owners need one linked Ethereum wallet each. Manage wallets in Settings → Profile.'}
              {c.settlement === 'wallets_required' && ' Check both links before accepting.'}
              {' '}Accepting signs the terms. Funding and delivery require separate wallet actions on the web.
            </p>
          )}
          {children}
        </section>
      )}
      <p>Reward credits · {t.reward_credits ?? 'None'} (display only)</p>
      <p>
        {keys.map((key) => (
          <span key={key}>
            {t.limits[key] ? '✓' : 'Lifted ·'} {names[key]}
            <br />
          </span>
        ))}
      </p>
      {t.reply && (
        <p>
          Note · <bdi>{t.reply}</bdi>
        </p>
      )}
      {previous && (
        <details open>
          <summary>Changed terms</summary>
          {(Object.keys(t) as (keyof Terms)[]).filter(changed).map((key) => (
            <p key={key}>
              <mark>{key.replaceAll('_', ' ')}</mark> · previously{' '}
              {typeof previous[key] === 'object' ? JSON.stringify(previous[key]) : String(previous[key])}
            </p>
          ))}
        </details>
      )}
      {c.events
        .filter((e) => e.body && !['draft', 'offer', 'counter'].includes(e.kind))
        .map((e) => (
          <p key={e.revision}>
            <strong>
              {e.actor_user_id === user ? 'You' : 'Contact'} · {e.kind}
            </strong>
            <br />
            <ReportBody kind={e.kind} body={e.body!} />
          </p>
        ))}
      {action === 'answer' && c.recipient_has_machine === false && (
        <p role="status">
          The recipient has no verified computer yet. You can accept now. Work waits until they{' '}
          <a href="https://scholarcal.com/download">add a computer</a>.
        </p>
      )}
      {(edit || action === 'publish') && (
        <p>
          Study help and drafts for review are welcome. No taking exams or submitting someone else’s graded
          work.
        </p>
      )}
      {edit ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            post('answer', { action: 'counter', terms: edit })
          }}
        >
          <label>
            Task
            <textarea
              required
              maxLength={4000}
              value={edit.task}
              onChange={(e) => setEdit({ ...edit, task: e.target.value })}
            />
          </label>
          <label>
            Deliverable
            <textarea
              required
              maxLength={4000}
              value={edit.deliverable}
              onChange={(e) => setEdit({ ...edit, deliverable: e.target.value })}
            />
          </label>
          <label>
            Return as
            <select
              value={edit.return_method}
              onChange={(e) => setEdit({ ...edit, return_method: e.target.value as Terms['return_method'] })}
            >
              <option value="link">Link</option>
              <option value="report_text">Report</option>
            </select>
          </label>
          {(['deadline', 'expiry'] as const).map((k) => (
            <label key={k}>
              {k === 'deadline' ? 'Due' : 'Offer expires'}
              <input
                type="datetime-local"
                required={k === 'expiry'}
                value={local(edit[k])}
                onChange={(e) =>
                  setEdit({ ...edit, [k]: e.target.value ? new Date(e.target.value).toISOString() : null })
                }
              />
            </label>
          ))}
          <label>
            Reward credits
            <input
              type="number"
              min={0}
              value={edit.reward_credits ?? ''}
              onChange={(e) =>
                setEdit({ ...edit, reward_credits: e.target.value === '' ? null : Number(e.target.value) })
              }
            />
          </label>
          {keys.map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={edit.limits[k]}
                disabled={user !== c.recipient_user_id && t.limits[k]}
                onChange={(e) => setEdit({ ...edit, limits: { ...edit.limits, [k]: e.target.checked } })}
              />{' '}
              {names[k]}
            </label>
          ))}
          <label>
            Note
            <textarea
              maxLength={1000}
              value={edit.reply ?? ''}
              onChange={(e) => setEdit({ ...edit, reply: e.target.value || null })}
            />
          </label>
          <button type="button" onClick={() => setEdit(null)}>
            Back
          </button>
          <button className="primary">Send counter</button>
        </form>
      ) : mode === 'quote' && print ? (
        <QuoteForm
          order={print}
          back={() => setMode(null)}
          send={(deliverable) =>
            post('answer', {
              action: 'counter',
              terms: {
                ...t,
                deliverable,
                reply: null,
                expiry: new Date(Date.now() + 72 * 3600000).toISOString(),
              },
            })
          }
        />
      ) : mode ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (mode === 'cancel') post('cancel', { reason: note })
            else post('confirm', { decision: 'not_what_i_asked', question: note })
          }}
        >
          <label>
            {mode === 'cancel' ? 'Reason for cancellation' : 'What should change?'}
            <textarea required maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button
            type="button"
            onClick={() => {
              setNote('')
              setMode(null)
            }}
          >
            Back
          </button>
          <button disabled={!note.trim()}>
            {mode === 'cancel' ? 'Confirm cancellation' : 'Reopen with question'}
          </button>
        </form>
      ) : (
        <div>
          {quotable && (
            <button className="primary" onClick={() => setMode('quote')}>
              {print?.quote ? 'Change quote' : 'Send a quote'}
            </button>
          )}
          {action === 'answer' && (
            <>
              <button
                className={quotable && !print?.quote ? undefined : 'primary'}
                disabled={blocked}
                onClick={() => post('answer', { action: 'accept' })}
              >
                Accept
              </button>
              <button onClick={() => post('answer', { action: 'decline' })}>Decline</button>
              <button
                onClick={() =>
                  setEdit({
                    ...t,
                    limits: { ...t.limits },
                    reply: null,
                    expiry: new Date(Date.now() + 72 * 3600000).toISOString(),
                  })
                }
              >
                Modify
              </button>
            </>
          )}
          {action === 'publish' && (
            <button className="primary" onClick={() => post('', { draft_id: c.id })}>
              Send contract
            </button>
          )}
          {action === 'confirm' && (
            <>
              <button className="primary" onClick={() => post('confirm', { decision: 'received' })}>
                Received
              </button>
              <button onClick={() => setMode('question')}>Not what I asked</button>
            </>
          )}
          {action !== 'answer' &&
            ['draft', 'offered', 'countered', 'accepted', 'in_progress', 'delivered'].includes(c.state) && (
              <button onClick={() => setMode('cancel')}>
                {action === 'publish' ? 'Discard draft' : 'Cancel contract'}
              </button>
            )}
        </div>
      )}
    </fieldset>
  )
}
