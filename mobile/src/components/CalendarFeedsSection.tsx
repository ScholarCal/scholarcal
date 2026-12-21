import { useCallback, useEffect, useState } from 'react'
import { Link2, RefreshCw, Rss, Trash2 } from 'lucide-react'
import { CanvasFeedRefresh } from '../../../lib/integrations/CanvasFeedRefresh'
import { isCanvasFeed } from '../../../lib/integrations/canvasFeedLinks'
import { apiJson, deleteJson, postJson } from '../lib/api'

/**
 * Subscribing to an iCal or Canvas feed, from the app.
 *
 * The web has had this since feeds existed; the app had Integrations and
 * Connected calendars but no way to add a feed, so anyone whose school
 * publishes a Canvas link had to find a desktop browser to use it — on an app
 * whose whole point is the calendar in your pocket.
 */

type Subscription = {
  id: string
  name: string | null
  feed_url: string
  enabled: boolean
  last_synced_at: string | null
  last_error: string | null
}

/** A feed URL is long and meaningless; its host is the part worth showing. */
function feedLabel(subscription: Subscription): string {
  if (subscription.name?.trim()) return subscription.name.trim()
  try {
    return new URL(subscription.feed_url).hostname.replace(/^www\./, '')
  } catch {
    return subscription.feed_url.slice(0, 40)
  }
}

function syncedLabel(subscription: Subscription): string {
  if (subscription.last_error) return subscription.last_error.slice(0, 80)
  if (!subscription.last_synced_at) return 'Not synced yet'
  return `Synced ${new Date(subscription.last_synced_at).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })}`
}

export function CalendarFeedsSection({ online }: { online: boolean }) {
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([])
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null)

  const load = useCallback(async () => {
    if (!online) return
    try {
      const result = await apiJson<{ subscriptions: Subscription[] }>('/api/calendar/subscriptions')
      setSubscriptions(result.subscriptions ?? [])
    } catch {
      // The section is additive; a failed read leaves the rest of Settings usable.
    }
  }, [online])

  useEffect(() => { void load() }, [load])

  const add = async () => {
    const trimmed = url.trim()
    if (!trimmed) return
    setBusy(true); setMessage(null)
    try {
      await postJson('/api/calendar/subscriptions', { url: trimmed })
      setUrl('')
      setMessage({ tone: 'success', text: 'Feed added. Its events are syncing now.' })
      await load()
    } catch (cause) {
      // The server validates the feed before saving, so its message is the
      // useful one ("could not fetch", "not a calendar") — not a generic error.
      setMessage({ tone: 'error', text: cause instanceof Error ? cause.message : 'Could not add that feed.' })
    } finally {
      setBusy(false)
    }
  }

  const remove = async (subscription: Subscription) => {
    setBusy(true); setMessage(null)
    try {
      await deleteJson(`/api/calendar/subscriptions/${subscription.id}`)
      setSubscriptions((current) => current.filter((item) => item.id !== subscription.id))
    } catch (cause) {
      setMessage({ tone: 'error', text: cause instanceof Error ? cause.message : 'Could not remove that feed.' })
    } finally {
      setBusy(false)
    }
  }

  return <section className="settings-section">
    <h2>Calendar feeds</h2>
    <p className="muted">
      Subscribe to an iCal link — a Canvas calendar feed, a team schedule, a sports fixture list.
      ScholarCal keeps it in step, and the events show on your calendar like any other.
    </p>

    {subscriptions.map((subscription) => <article className="setting-row" key={subscription.id}>
      <Rss />
      <div className="setting-main">
        <strong>{feedLabel(subscription)}</strong>
         {isCanvasFeed(subscription) ? (
          <CanvasFeedRefresh mobile feed={subscription} disabled={!online || busy} refresh={async (path, body) => {
            await postJson(path, body)
            await load()
          }} />
        ) : <small className={subscription.last_error ? 'feed-error' : undefined}>{syncedLabel(subscription)}</small>}
      </div>
      <button
        className="icon-button"
        disabled={!online || busy}
        onClick={() => void remove(subscription)}
        aria-label={`Remove ${feedLabel(subscription)}`}
      >
        <Trash2 />
      </button>
    </article>)}

    <div className="feed-add">
      <label className="sr-only" htmlFor="feed-url">Calendar feed URL</label>
      <input
        id="feed-url"
        type="url"
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        placeholder="https://…/calendar.ics"
        value={url}
        disabled={!online || busy}
        onChange={(event) => setUrl(event.target.value)}
      />
      <button className="button primary compact" disabled={!online || busy || !url.trim()} onClick={() => void add()}>
        {busy ? <RefreshCw className="spin" /> : <Link2 />}
        Add
      </button>
    </div>

    {message ? <p className={message.tone === 'error' ? 'feed-message error' : 'feed-message success'}>{message.text}</p> : null}
  </section>
}
