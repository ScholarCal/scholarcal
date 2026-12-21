import { useEffect, useState } from 'react'
import { Link2, Loader2, Mail, Trash2, Users, X } from 'lucide-react'
import { Share } from '@capacitor/share'
import {
  canManageMember,
  canShareCalendar,
  describeRole,
  inviteOutcome,
  looksLikeEmail,
  rosterEntryLabel,
  type InvitableRole,
  type RosterEntry,
} from '../lib/calendarSharing'
import {
  fetchCalendarRoster,
  inviteToCalendar,
  removeCalendarMember,
  revokeCalendarInvitation,
  setCalendarMemberRole,
  type SharedCalendar,
} from '../lib/sharedCalendars'
import { ModalSheet } from './ModalSheet'

/**
 * Sharing one calendar.
 *
 * The phone could list shared calendars and nothing else, so "let Hanna see my
 * work calendar" had no answer here. This is the write half of
 * src/components/SharedCalendarsSidebar.tsx, reduced to what a phone needs:
 * invite somebody, and see who is already on it.
 */
export function CalendarSharingSheet({ calendar, onClose }: {
  calendar: SharedCalendar
  onClose: () => void
}) {
  const [role, setRole] = useState<InvitableRole>('viewer')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ title: string; detail: string; ok: boolean } | null>(null)
  const [roster, setRoster] = useState<RosterEntry[] | null>(null)

  const owner = canShareCalendar(calendar.role)

  const loadRoster = async () => {
    try {
      const result = await fetchCalendarRoster(calendar.id)
      const members: RosterEntry[] = (result.members ?? []).map((member) => ({
        kind: 'member' as const,
        userId: member.userId ?? '',
        email: member.email ?? '',
        role: member.role ?? 'viewer',
        isOwner: member.isOwner,
        isSelf: member.isSelf,
        acceptedAt: member.acceptedAt ?? null,
      }))
      const invitations: RosterEntry[] = (result.invitations ?? []).map((invitation) => ({
        kind: 'invitation' as const,
        id: invitation.id ?? '',
        email: invitation.email ?? null,
        role: invitation.role ?? 'viewer',
        isOpenLink: invitation.isOpenLink,
      }))
      return [...members, ...invitations]
    } catch {
      // A roster that will not load must not stop someone inviting; the empty
      // state says so rather than blocking the half that still works.
      return []
    }
  }

  useEffect(() => {
    let live = true
    void loadRoster().then((entries) => { if (live) setRoster(entries) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendar.id])

  const refreshRoster = async () => {
    setRoster(null)
    setRoster(await loadRoster())
  }

  /** Removing somebody is not undoable from here, so it is confirmed first. */
  const removeEntry = async (entry: RosterEntry) => {
    const who = entry.kind === 'member' ? entry.email : (entry.email ?? 'this link')
    const question = entry.kind === 'member'
      ? `Remove ${who} from ${calendar.name}? They will lose access to its events.`
      : `Cancel the invitation for ${who}? The link they were sent will stop working.`
    if (!window.confirm(question)) return
    setBusy(true)
    setNote(null)
    try {
      if (entry.kind === 'member') await removeCalendarMember(calendar.id, entry.userId)
      else await revokeCalendarInvitation(calendar.id, entry.id)
      await refreshRoster()
    } catch (cause) {
      setNote({
        title: 'Could not remove',
        detail: cause instanceof Error ? cause.message : 'Something went wrong.',
        ok: false,
      })
    } finally {
      setBusy(false)
    }
  }

  const changeRole = async (entry: Extract<RosterEntry, { kind: 'member' }>) => {
    const next = entry.role === 'editor' ? 'viewer' : 'editor'
    setBusy(true)
    setNote(null)
    try {
      await setCalendarMemberRole(calendar.id, entry.userId, next)
      await refreshRoster()
    } catch (cause) {
      setNote({
        title: 'Could not change that',
        detail: cause instanceof Error ? cause.message : 'Something went wrong.',
        ok: false,
      })
    } finally {
      setBusy(false)
    }
  }

  /**
   * Puts the one-time link somewhere the person can actually use it.
   *
   * The clipboard can be refused in a web view, so the result is reported
   * rather than assumed — `inviteOutcome` only promises a copy that happened.
   */
  const copyLink = async (url: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(url)
      return true
    } catch {
      return false
    }
  }

  const invite = async (kind: 'email' | 'link') => {
    if (kind === 'email' && !looksLikeEmail(email)) {
      setNote({ title: 'Check that address', detail: 'That does not look like an email address.', ok: false })
      return
    }
    setBusy(true)
    setNote(null)
    try {
      const result = await inviteToCalendar(
        calendar.id,
        kind === 'email' ? { kind, email: email.trim(), role } : { kind, role },
      )
      const joinUrl = result.invitation?.join_url ?? null
      const linkCopied = joinUrl ? await copyLink(joinUrl) : false
      const outcome = inviteOutcome({
        email: kind === 'email' ? email.trim() : null,
        role,
        delivery: result.delivery?.status ?? undefined,
        linkCopied,
      })
      setNote({ title: outcome.title, detail: outcome.detail, ok: outcome.delivered })
      if (kind === 'email') setEmail('')
      // Nothing was sent, so hand them the share sheet to send it themselves.
      if (!outcome.delivered && joinUrl) {
        await Share.share({
          title: `Join ${calendar.name} on ScholarCal`,
          text: `You have been invited to the ${calendar.name} calendar.`,
          url: joinUrl,
        }).catch(() => undefined)
      }
      await refreshRoster()
    } catch (cause) {
      setNote({
        title: 'Could not invite',
        detail: cause instanceof Error ? cause.message : 'Something went wrong.',
        ok: false,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalSheet onClose={onClose} labelledBy="calendar-sharing-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">SHARE</p>
          <h2 id="calendar-sharing-title">{calendar.name}</h2>
        </div>
        <button className="icon-button" aria-label="Close" onClick={onClose}><X /></button>
      </div>

      {owner ? (
        <div className="form-stack">
          <fieldset className="destination-picker">
            <legend>They can</legend>
            <div className="conference-options">
              <button
                type="button"
                className={`button compact ${role === 'viewer' ? 'primary' : 'secondary'}`}
                aria-pressed={role === 'viewer'}
                onClick={() => setRole('viewer')}
              >
                View only
              </button>
              <button
                type="button"
                className={`button compact ${role === 'editor' ? 'primary' : 'secondary'}`}
                aria-pressed={role === 'editor'}
                onClick={() => setRole('editor')}
              >
                Edit
              </button>
            </div>
            <small>{describeRole(role)}</small>
          </fieldset>

          <label>Their email
            <input
              type="email"
              inputMode="email"
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="hanna@example.com"
              value={email}
              onChange={(event) => { setEmail(event.target.value); setNote(null) }}
            />
          </label>

          <div className="inline-actions">
            <button className="button primary grow" disabled={busy} onClick={() => void invite('email')}>
              {busy ? <Loader2 className="spin" /> : <Mail size={17} />} Send invite
            </button>
            <button className="button secondary" disabled={busy} onClick={() => void invite('link')}>
              <Link2 size={17} /> Link
            </button>
          </div>
        </div>
      ) : (
        <div className="notice">
          Only the owner of a calendar can invite people to it. You are {calendar.role === 'editor' ? 'an editor' : 'a viewer'} on this one.
        </div>
      )}

      {note ? <div className={note.ok ? 'notice' : 'notice error'}><strong>{note.title}</strong><br />{note.detail}</div> : null}

      <div className="section-heading" style={{ marginTop: '1rem' }}>
        <div><h3><Users size={16} /> Who can see it</h3></div>
      </div>
      {roster === null ? (
        <div className="sheet-loading"><Loader2 className="spin" /> Loading…</div>
      ) : roster.length === 0 ? (
        <p className="muted">Nobody else yet.</p>
      ) : (
        <ul className="destination-list">
          {roster.map((entry, index) => {
            const label = rosterEntryLabel(entry)
            const manageable = canManageMember(calendar.role, entry)
            return (
              <li key={`${entry.kind}:${entry.email ?? 'link'}:${index}`} className="roster-row">
                <div className="setting-main">
                  <strong>{label.title}</strong>
                  <small>{label.detail}</small>
                </div>
                {manageable ? (
                  <div className="inline-actions">
                    {/* Only an accepted member has a role to change; an
                        invitation's role is fixed until it is accepted. */}
                    {entry.kind === 'member' ? (
                      <button
                        className="button secondary compact"
                        disabled={busy}
                        onClick={() => void changeRole(entry)}
                      >
                        Make {entry.role === 'editor' ? 'viewer' : 'editor'}
                      </button>
                    ) : null}
                    <button
                      className="icon-button danger-text"
                      disabled={busy}
                      aria-label={entry.kind === 'member' ? `Remove ${label.title}` : `Cancel invitation for ${label.title}`}
                      onClick={() => void removeEntry(entry)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </ModalSheet>
  )
}
