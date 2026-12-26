import { useEffect, useState } from 'react'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { ContractDetail, type Detail } from '../../../src/components/contracts/ContractDetail'
import '../../../src/components/contracts/detail.css'
import { apiJson, postJson } from '../lib/api'
import { CONTRACT_TAP, takeContract, immediateAnswer, signedAction } from '../lib/contracts'
import { ModalSheet } from './ModalSheet'

const owner = registerPlugin<{ sign: Parameters<typeof signedAction>[3] }>('ContractOwner')
async function submit(c: Detail, user: string, path: string, body: Record<string, unknown>) {
  const payload =
    Capacitor.getPlatform() === 'ios'
      ? await signedAction(
          c,
          user,
          body,
          (options) => owner.sign(options),
          (registration) => postJson('/api/contracts/owner-key', registration)
        )
      : body
  await postJson(path, payload)
}

// A notification supplies routing and a revision, never the terms to sign.
export function ContractPrompt({ user }: { user: string }) {
  const [contract, setContract] = useState<Detail>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [visible, setVisible] = useState(false)
  const [tap, setTap] = useState<ReturnType<typeof takeContract>>()
  useEffect(() => {
    const receive = () => {
      const next = takeContract()
      if (next) setTap(next)
    }
    window.addEventListener(CONTRACT_TAP, receive)
    receive()
    return () => window.removeEventListener(CONTRACT_TAP, receive)
  }, [])
  useEffect(() => {
    let active = true

    async function open() {
      const id = tap?.id
      if (!id) return

      setVisible(true)
      setBusy(true)
      setError('')
      setContract(undefined)
      try {
        const c = await apiJson<Detail>(`/api/contracts/${id}`)
        if (!active) return
        setContract(c)
        const decision = tap && immediateAnswer(tap, c, user)
        if (decision) {
          await submit(c, user, '/api/contracts/' + id + '/answer', {
            action: decision,
            revision: c.revision,
            contract_request_id: crypto.randomUUID(),
          })
          if (active) setVisible(false)
        }
      } catch {
        if (active) setError('Could not open or answer this contract. Review it before trying again.')
      } finally {
        if (active) setBusy(false)
      }
    }
    void open()
    return () => {
      active = false
    }
  }, [user, tap])
  if (!visible) return null
  return (
    <ModalSheet
      onClose={() => {
        if (!busy) {
          setVisible(false)
          setTap(undefined)
        }
      }}
      labelledBy="contract-title"
    >
      <h2 id="contract-title">Task contract</h2>
      {busy && <p role="status">Checking contract…</p>}
      {error && <p role="alert">{error}</p>}
      {contract && (
        <>
          <p>
            {user === contract.sender_user_id ? 'To' : 'From'} ·{' '}
            {tap?.peer && <bdi>{tap.peer} · </bdi>}
            <small>{user === contract.sender_user_id ? contract.recipient_user_id : contract.sender_user_id}</small>
          </p>
          <ContractDetail
            c={contract}
            key={contract.id + contract.revision}
            user={user}
            initialAction={tap?.modify ? 'modify' : undefined}
            loadSchedule={apiJson}
            busy={busy}
            write={async (path, body) => {
              setBusy(true)
              setError('')
              try {
                await submit(contract, user, path, body)
                setVisible(false)
                setTap(undefined)
              } catch {
                setError('Could not submit. Refresh and review the latest terms.')
              } finally {
                setBusy(false)
              }
            }}
          />
        </>
      )}
      {error && tap && (
        <button className="button" onClick={() => setTap({ ...tap, decision: null })}>
          Refresh
        </button>
      )}
    </ModalSheet>
  )
}
