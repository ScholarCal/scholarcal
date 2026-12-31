import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
export function Consent({
  email,
  name,
  host,
  scopes,
  local,
  csrf,
}: {
  email: string
  name: string
  host: string
  scopes: string[]
  local: boolean
  csrf: string
}) {
  return (
    <main className="min-h-screen bg-muted/40 flex items-center justify-center p-4">
      <Card className="w-full max-w-md p-6 space-y-5 break-words">
        <div className="text-sm font-semibold">ScholarCal</div>
        <div>
          <h1 className="text-2xl font-semibold">
            Connect <bdi>{name}</bdi>?
          </h1>
          <p className="text-sm text-amber-700 dark:text-amber-400">Not verified by ScholarCal</p>
        </div>
        <div className="rounded-xl bg-muted p-4">
          <p className="text-sm text-muted-foreground">You’ll return to</p>
          <strong className="text-xl break-all">{host}</strong>
          {local && <p>Only continue if you started this from an app on this computer.</p>}
        </div>
        <p className="text-sm">
          Signed in as <strong>{email}</strong>
        </p>
        <form method="post" action="/api/oauth/consent" className="space-y-5">
          <input type="hidden" name="csrf" value={csrf} />
          <ul className="list-disc pl-5 space-y-2 text-sm">
            {scopes.includes('agent:read') && (
              <li>See your calendars, events, free time, notes and meeting summaries</li>
            )}
            {scopes.includes('agent:write') && (
              <li>Add, change and cancel events, schedule with your contacts, and spend credits</li>
            )}
          </ul>
          {scopes.length === 2 && (
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" name="readonly" />
              Read only
            </label>
          )}
          <p className="text-xs text-muted-foreground">You can disconnect this app in Settings → API Keys.</p>
          <div className="grid grid-cols-2 gap-3">
            <Button type="submit" name="decision" value="deny" variant="outline">
              Deny
            </Button>
            <Button type="submit" name="decision" value="approve">
              Approve
            </Button>
          </div>
        </form>
      </Card>
    </main>
  )
}
