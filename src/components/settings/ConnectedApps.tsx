'use client'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
type Grant = {
  id: string
  key_id: string
  client_name: string
  redirect_host: string
  scopes: string[]
  created_at: string
  last_used_at: string | null
}
type Policy = { key_id: string; allow_writes: boolean; monthly_cap: number }
export type Connections = { grants: Grant[]; policies: Policy[] }
export function ConnectedApps({
  connections,
  keys,
  reload,
}: {
  connections: Connections
  keys: { id: string; label: string }[]
  reload: () => void
}) {
  async function save(body: URLSearchParams) {
    try {
      const r = await fetch('/api/oauth/settings', { method: 'POST', body })
      if (!r.ok) throw Error()
      reload()
    } catch {
      toast({ title: 'Could not update settings', variant: 'destructive' })
    }
  }
  const policy = (id: string) => {
    const p = connections.policies.find((row) => row.key_id === id)
    if (!p) return null
    return (
      <form
        className="flex flex-wrap gap-3 items-center text-sm"
        onSubmit={(e) => {
          e.preventDefault()
          void save(new URLSearchParams(new FormData(e.currentTarget) as any))
        }}
      >
        <input name="key" type="hidden" value={id} />
        <label>
          Monthly credits{' '}
          <input
            className="rounded-md border bg-background px-2 py-1 w-28"
            type="number"
            min="0"
            max="2147483647"
            required
            name="cap"
            defaultValue={p.monthly_cap}
          />
        </label>
        <label>
          <input type="checkbox" name="writes" defaultChecked={p.allow_writes} /> Allow writes
        </label>
        <Button type="submit" variant="outline" size="sm">
          Save
        </Button>
      </form>
    )
  }
  return (
    <Card className="space-y-4 p-6 break-words">
      <h2 className="text-lg font-semibold">Connected apps</h2>
      {!connections.grants.length && <p className="text-sm text-muted-foreground">No apps connected.</p>}
      {connections.grants.map((g) => (
        <section key={g.id} className="space-y-3 border-t pt-4">
          <div className="flex flex-wrap justify-between gap-2 items-center">
            <h3 className="font-medium break-all">
              <bdi>{g.client_name}</bdi> <span className="text-xs text-amber-700">Not verified</span>
            </h3>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void save(new URLSearchParams({ disconnect: g.id }))}
            >
              Disconnect
            </Button>
          </div>
          <p className="text-sm">
            {g.redirect_host} · {g.scopes.map((s) => s.slice(6)).join(' and ')}
          </p>
          <p className="text-xs text-muted-foreground">
            Connected {new Date(g.created_at).toLocaleDateString()} · Last used{' '}
            {g.last_used_at ? new Date(g.last_used_at).toLocaleString() : 'Never'}
          </p>
          {policy(g.key_id)}
        </section>
      ))}
      {keys
        .filter((k) => connections.policies.some((p) => p.key_id === k.id))
        .map((k) => (
          <section className="border-t pt-4 space-y-2" key={k.id}>
            <h3>API key · {k.label}</h3>
            {policy(k.id)}
          </section>
        ))}
    </Card>
  )
}
