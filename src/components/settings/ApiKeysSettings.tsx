'use client'

import { ConnectedApps,type Connections } from './ConnectedApps'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, Copy, Download, Loader2, Plus, Trash2, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/use-toast'
import { copyText } from '@/lib/clipboard'
import { buildApiKeyFile } from '@/lib/auth/apiKeyFile'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type ApiKeyRow = {
  id: string
  key_prefix: string
  label: string
  scopes: string[]
  last_used_at: string | null
  expires_at: string | null
  revoked_at: string | null
  created_at: string
}

type CreatedKey = {
  id: string
  key: string
  key_prefix: string
  label: string
  scopes: string[]
  expires_at: string | null
  created_at: string
}

function formatDate(value: string | null): string {
  if (!value) return 'Never'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function downloadKeyFile(reveal: CreatedKey, format: 'env' | 'json') {
  const file = buildApiKeyFile(reveal, format)
  const link = document.createElement('a')
  link.download = file.name
  const url = URL.createObjectURL(new Blob([file.contents], {
    type: format === 'json' ? 'application/json' : 'text/plain',
  }))
  try {
    link.href = url
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

export function ApiKeysSettings() {
  const [connections,setConnections]=useState<Connections>()
  const [keys, setKeys] = useState<ApiKeyRow[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [label, setLabel] = useState('My API key')
  const [expiresAt, setExpiresAt] = useState('')
  const [allowRead, setAllowRead] = useState(true)
  const [allowWrite, setAllowWrite] = useState(true)
  const [createdKey, setCreatedKey] = useState<CreatedKey | null>(null)

  const loadKeys = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/keys', { credentials: 'include' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not load API keys')
      setConnections(body.connections)
      setKeys(Array.isArray(body.keys) ? body.keys : [])
    } catch (error) {
      toast({
        title: 'API keys unavailable',
        description: error instanceof Error ? error.message : 'Could not load API keys',
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadKeys() }, [loadKeys])

  const scopes = useMemo(() => {
    const next: string[] = []
    if (allowRead) next.push('agent:read')
    if (allowWrite) next.push('agent:write')
    return next
  }, [allowRead, allowWrite])

  const createKey = async () => {
    setCreating(true)
    try {
      const response = await fetch('/api/keys', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: label.trim() || 'default',
          scopes,
          ...(expiresAt ? { expires_at: new Date(expiresAt).toISOString() } : {}),
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not create API key')
      const { key, ...metadata } = body as CreatedKey
      setCopied(false)
      setCreatedKey({ ...metadata, key })
      if (connections) void loadKeys()
      setKeys((current) => [{ ...metadata, last_used_at: null, revoked_at: null }, ...current])
      setLabel('My API key')
      setExpiresAt('')
      setAllowRead(true)
      setAllowWrite(true)
      toast({ title: 'API key created', description: 'Copy or download your key now. It’s shown only once.' })
    } catch (error) {
      toast({
        title: 'Creation failed',
        description: error instanceof Error ? error.message : 'Could not create API key',
        variant: 'destructive',
      })
    } finally {
      setCreating(false)
    }
  }

  const copyKey = async (key: string) => {
    if (await copyText(key)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
      toast({ title: 'Copied', description: 'API key copied to clipboard.' })
    } else {
      toast({ title: 'Copy failed', description: 'Select the key and copy it manually (Ctrl/Cmd+C).', variant: 'destructive' })
    }
  }

  const revokeKey = async (id: string) => {
    if (!window.confirm('Revoke this API key? Existing apps using it will stop working.')) return
    setRevokingId(id)
    try {
      const response = await fetch(`/api/keys/${id}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not revoke API key')
      setCreatedKey((current) => current?.id === id ? null : current)
      if (connections) void loadKeys()
      setKeys((current) => current.map((key) => (
        key.id === id ? { ...key, revoked_at: new Date().toISOString() } : key
      )))
      toast({ title: 'API key revoked', description: 'The key can no longer be used.' })
    } catch (error) {
      toast({
        title: 'Revoke failed',
        description: error instanceof Error ? error.message : 'Could not revoke API key',
        variant: 'destructive',
      })
    } finally {
      setRevokingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {connections&&<ConnectedApps connections={connections} keys={keys} reload={loadKeys}/>}
      <Card className="p-6 space-y-4">
        <div className="flex items-start gap-3">
          <KeyRound className="mt-0.5 h-5 w-5 text-primary" />
          <div>
            <h2 className="text-lg font-semibold">API Keys</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Generate keys for apps, scripts, or agents built on top of the ScholarCal API.
              Connecting Claude, ChatGPT, or Codex? The setup prompt is on the{' '}
              <a href="/scholarcal" className="underline underline-offset-4">agent setup page</a>
              {' '}— you only need a key from here, not an OpenAI or Anthropic key.
              The plaintext key is shown once when created.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="api-key-label">Label</Label>
            <Input
              id="api-key-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="My Scheduling App"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="api-key-expiry">Expiration date</Label>
            <Input
              id="api-key-expiry"
              type="datetime-local"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label>Scopes</Label>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox checked={allowRead} onCheckedChange={(checked) => setAllowRead(checked === true)} />
              agent:read
            </label>
            <label className="flex items-center gap-2">
              <Checkbox checked={allowWrite} onCheckedChange={(checked) => setAllowWrite(checked === true)} />
              agent:write
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            Use at least one scope. agent:read lets an app inspect data; agent:write lets it act.
          </p>
          <Button onClick={createKey} disabled={creating || scopes.length === 0}>
            {creating ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
            Generate key
          </Button>
        </div>
      </Card>

      {createdKey && (
        <Card className="p-6 space-y-3 border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/60 dark:bg-emerald-950/30">
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
            <Check className="h-4 w-4" />
            <span className="font-medium">New API key created</span>
            <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" onClick={() => setCreatedKey(null)}>
              Dismiss
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Copy or download this key now. Once you dismiss it, only the prefix will be visible.
          </p>
          <code className="block rounded-md border bg-background p-3 text-xs break-all">{createdKey.key}</code>
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm">
                  <Download className="mr-1.5 h-4 w-4" />
                  Download key file
                  <ChevronDown className="ml-1.5 h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => downloadKeyFile(createdKey, 'env')}>
                  scholarcal.env
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => downloadKeyFile(createdKey, 'json')}>
                  scholarcal-credentials.json
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" variant="outline" onClick={() => void copyKey(createdKey.key)}>
              {copied ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            The file contains your full key. Keep it private and give your agent the file path only.
          </p>
          <p className="text-xs text-muted-foreground break-words">
            Label: {createdKey.label} · Scopes: {createdKey.scopes.join(', ')} · Expires: {formatDate(createdKey.expires_at)}
          </p>
        </Card>
      )}

      <Card className="p-6 space-y-4">
        <div>
          <h3 className="text-base font-semibold">Existing keys</h3>
          <p className="text-sm text-muted-foreground">Revoke keys you no longer use. Active keys are shown with their prefix only.</p>
        </div>

        {loading ? (
          <div className="flex items-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading keys…
          </div>
        ) : keys.length === 0 ? (
          <p className="text-sm text-muted-foreground">No API keys yet.</p>
        ) : (
          <div className="space-y-3">
            {keys.map((key) => (
              <div key={key.id} className="rounded-md border p-3 text-sm space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{key.label}</p>
                    <p className="text-xs text-muted-foreground">{key.key_prefix}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {key.revoked_at ? (
                      <span className="text-xs text-destructive">Revoked</span>
                    ) : (
                      <span className="text-xs text-emerald-700 dark:text-emerald-300">Active</span>
                    )}
                    {!key.revoked_at && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        disabled={revokingId === key.id}
                        onClick={() => void revokeKey(key.id)}
                      >
                        {revokingId === key.id ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Trash2 className="mr-1 h-3.5 w-3.5" />}
                        Revoke
                      </Button>
                    )}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">Scopes: {key.scopes.join(', ') || 'none'}</p>
                <p className="text-xs text-muted-foreground">Last used: {formatDate(key.last_used_at)}</p>
                <p className="text-xs text-muted-foreground">Expires: {formatDate(key.expires_at)}</p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
