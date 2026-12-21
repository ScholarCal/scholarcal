'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Cable, ChevronDown, ChevronUp, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/use-toast'
import { formFromPreset, toggleAllowedTool, type McpConnectionFormValues } from '@/lib/mcp/connectionForm'
import { getMcpPreset, listMcpPresets, type McpPresetId } from '@/lib/mcp/presets'
import type { PublicMcpConnection } from '@/lib/mcp/connections'

type DiscoveredTool = {
  name: string
  description?: string
  inputSchema?: unknown
  allowed: boolean
}

const PRESETS = listMcpPresets()

async function responseError(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({}))
  return typeof body?.error === 'string' ? body.error : fallback
}

export function McpConnectorsSettings() {
  const [connections, setConnections] = useState<PublicMcpConnection[]>([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState<McpConnectionFormValues>(() => formFromPreset('google_calendar'))
  const [submitting, setSubmitting] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [toolsByConnection, setToolsByConnection] = useState<Record<string, DiscoveredTool[]>>({})
  const [toolLoading, setToolLoading] = useState<string | null>(null)
  const [busyConnection, setBusyConnection] = useState<string | null>(null)
  const [rotatingTokens, setRotatingTokens] = useState<Record<string, string>>({})

  const loadConnections = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/mcp/connections', { credentials: 'include' })
      if (!response.ok) throw new Error(await responseError(response, 'Could not load MCP connectors'))
      const body = await response.json()
      setConnections(body.connections ?? [])
    } catch (error) {
      toast({ title: 'Connectors unavailable', description: error instanceof Error ? error.message : 'Could not load connectors', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadConnections() }, [loadConnections])

  const choosePreset = (id: McpPresetId) => setForm(formFromPreset(id))

  const addConnector = async () => {
    setSubmitting(true)
    try {
      const response = await fetch('/api/mcp/connections', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preset_id: form.preset_id,
          name: form.name,
          server_url: form.server_url,
          auth_type: form.auth_type,
          ...(form.auth_type === 'bearer' ? { bearer_token: form.bearer_token } : {}),
          allowed_tools: form.allowed_tools,
          status: 'active',
        }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Could not add connector'))
      const body = await response.json()
      setConnections((current) => [body.connection, ...current])
      setShowAdd(false)
      setForm(formFromPreset('google_calendar'))
      toast({ title: 'Connector added', description: `${body.connection.name} is ready.` })
    } catch (error) {
      toast({ title: 'Add failed', description: error instanceof Error ? error.message : 'Could not add connector', variant: 'destructive' })
    } finally {
      setSubmitting(false)
    }
  }

  const discoverTools = async (connection: PublicMcpConnection) => {
    setToolLoading(connection.id)
    try {
      const response = await fetch(`/api/mcp/connections/${connection.id}/tools`, { credentials: 'include' })
      if (!response.ok) throw new Error(await responseError(response, 'Could not discover tools'))
      const body = await response.json()
      setToolsByConnection((current) => ({ ...current, [connection.id]: body.tools ?? [] }))
    } catch (error) {
      toast({ title: 'Tool discovery failed', description: error instanceof Error ? error.message : 'Could not discover tools', variant: 'destructive' })
    } finally {
      setToolLoading(null)
    }
  }

  const toggleExpanded = (connection: PublicMcpConnection) => {
    const opening = expanded !== connection.id
    setExpanded(opening ? connection.id : null)
    if (opening && !toolsByConnection[connection.id]) void discoverTools(connection)
  }

  const updateTool = async (connection: PublicMcpConnection, toolName: string, enabled: boolean) => {
    const allowedTools = toggleAllowedTool(connection.allowed_tools, toolName, enabled)
    setBusyConnection(connection.id)
    try {
      const response = await fetch(`/api/mcp/connections/${connection.id}`, {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowed_tools: allowedTools }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Could not update tool access'))
      const body = await response.json()
      setConnections((current) => current.map((item) => item.id === connection.id ? body.connection : item))
      setToolsByConnection((current) => ({
        ...current,
        [connection.id]: (current[connection.id] ?? []).map((tool) => tool.name === toolName ? { ...tool, allowed: enabled } : tool),
      }))
    } catch (error) {
      toast({ title: 'Allowlist update failed', description: error instanceof Error ? error.message : 'Could not update tool access', variant: 'destructive' })
    } finally { setBusyConnection(null) }
  }

  const rotateToken = async (connection: PublicMcpConnection) => {
    const bearerToken = rotatingTokens[connection.id]?.trim()
    if (!bearerToken) return
    setBusyConnection(connection.id)
    try {
      const response = await fetch(`/api/mcp/connections/${connection.id}`, {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bearer_token: bearerToken }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Could not rotate token'))
      setRotatingTokens((current) => ({ ...current, [connection.id]: '' }))
      toast({ title: 'Token updated', description: `${connection.name} will use the new bearer token.` })
    } catch (error) {
      toast({ title: 'Token update failed', description: error instanceof Error ? error.message : 'Could not rotate token', variant: 'destructive' })
    } finally { setBusyConnection(null) }
  }

  const removeConnection = async (connection: PublicMcpConnection) => {
    if (!window.confirm(`Remove ${connection.name}?`)) return
    setBusyConnection(connection.id)
    try {
      const response = await fetch(`/api/mcp/connections/${connection.id}`, { method: 'DELETE', credentials: 'include' })
      if (!response.ok) throw new Error(await responseError(response, 'Could not remove connector'))
      setConnections((current) => current.filter((item) => item.id !== connection.id))
      if (expanded === connection.id) setExpanded(null)
    } catch (error) {
      toast({ title: 'Removal failed', description: error instanceof Error ? error.message : 'Could not remove connector', variant: 'destructive' })
    } finally { setBusyConnection(null) }
  }

  const formValid = useMemo(() => Boolean(
    form.name.trim() && form.server_url.trim() && (form.auth_type === 'none' || form.bearer_token.trim()),
  ), [form])

  // Only offer a shortcut for something not already set up — a second Slack
  // connector is a legitimate thing to want, but it isn't what a prominent
  // "connect Slack" button should mean.
  const unconnectedPresets = useMemo(() => {
    const connected = new Set(connections.map((connection) => connection.preset_id).filter(Boolean))
    return PRESETS.filter((preset) => !connected.has(preset.id))
  }, [connections])

  const startFromPreset = (id: McpPresetId) => {
    setForm(formFromPreset(id))
    setShowAdd(true)
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2"><Cable className="h-5 w-5" /> MCP connectors</h2>
          <p className="mt-1 text-sm text-muted-foreground">Connect approved tools that ScholarCal can use after you confirm each call.</p>
        </div>
        <Button size="sm" onClick={() => setShowAdd((value) => !value)}><Plus className="mr-1.5 h-4 w-4" /> Add connector</Button>
      </div>

      {/*
        Named shortcuts for the services we already ship presets for. The preset
        dropdown inside the form has always carried Slack, Notion, and the rest,
        but it only appears after "Add connector" — so from the settings page it
        looked like ScholarCal supported nothing but a raw server URL. Same
        formFromPreset call either way; this only makes the options visible.
      */}
      {!loading && unconnectedPresets.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Quick connect</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {unconnectedPresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => startFromPreset(preset.id)}
                className="rounded-md border p-3 text-left transition-colors hover:bg-muted/50"
              >
                <span className="block text-sm font-medium">{preset.label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{preset.description}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {showAdd && (
        <Card className="p-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="mcp-preset">Preset</Label>
              <select id="mcp-preset" value={form.preset_id} onChange={(event) => choosePreset(event.target.value as McpPresetId)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                {PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              </select>
            </div>
            <div className="space-y-2"><Label htmlFor="mcp-name">Name</Label><Input id="mcp-name" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></div>
          </div>
          <div className="space-y-2"><Label htmlFor="mcp-url">MCP server URL</Label><Input id="mcp-url" type="url" placeholder="https://mcp.example.com/rpc" value={form.server_url} onChange={(event) => setForm((current) => ({ ...current, server_url: event.target.value }))} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="mcp-auth">Authentication</Label>
              <select id="mcp-auth" value={form.auth_type} onChange={(event) => setForm((current) => ({ ...current, auth_type: event.target.value as 'none' | 'bearer' }))} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="none">No authentication</option><option value="bearer">Bearer token</option>
              </select>
            </div>
            {form.auth_type === 'bearer' && <div className="space-y-2"><Label htmlFor="mcp-token">Bearer token</Label><Input id="mcp-token" type="password" autoComplete="off" value={form.bearer_token} onChange={(event) => setForm((current) => ({ ...current, bearer_token: event.target.value }))} /></div>}
          </div>
          <div className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground">Default access: {form.allowed_tools.join(', ')}</div>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setShowAdd(false)}>Cancel</Button><Button disabled={!formValid || submitting} onClick={addConnector}>{submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Connect</Button></div>
        </Card>
      )}

      {loading ? (
        <div className="flex justify-center py-10 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading connectors…</div>
      ) : connections.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">No MCP connectors yet.</Card>
      ) : connections.map((connection) => {
        const preset = connection.preset_id ? getMcpPreset(connection.preset_id) : null
        const tools = toolsByConnection[connection.id] ?? []
        const isBusy = busyConnection === connection.id
        return (
          <Card key={connection.id} className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <button className="min-w-0 flex-1 text-left" onClick={() => toggleExpanded(connection)}>
                <div className="flex items-center gap-2"><span className="truncate font-medium">{connection.name}</span><Badge variant={connection.status === 'active' ? 'default' : 'secondary'}>{connection.status}</Badge></div>
                <div className="mt-1 truncate text-xs text-muted-foreground">{preset?.label ?? 'Custom MCP'} · {connection.server_url}</div>
              </button>
              <Button variant="ghost" size="icon" onClick={() => toggleExpanded(connection)}>{expanded === connection.id ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button>
            </div>

            {expanded === connection.id && (
              <div className="space-y-4 border-t pt-3">
                <div className="flex items-center justify-between"><h3 className="text-sm font-medium">Allowed tools</h3><Button variant="outline" size="sm" disabled={toolLoading === connection.id} onClick={() => discoverTools(connection)}><RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${toolLoading === connection.id ? 'animate-spin' : ''}`} />Discover</Button></div>
                {toolLoading === connection.id && tools.length === 0 ? <p className="text-xs text-muted-foreground">Reading tool metadata…</p> : tools.length === 0 ? <p className="text-xs text-muted-foreground">No tools were reported by this server.</p> : (
                  <div className="space-y-2">{tools.map((tool) => (
                    <label key={tool.name} className="flex items-start gap-3 rounded-md border p-3 text-sm">
                      <Checkbox checked={tool.allowed} disabled={isBusy} onCheckedChange={(checked) => void updateTool(connection, tool.name, checked === true)} />
                      <span><span className="font-mono text-xs">{tool.name}</span>{tool.description && <span className="mt-0.5 block text-xs text-muted-foreground">{tool.description}</span>}</span>
                    </label>
                  ))}</div>
                )}
                {connection.auth_type === 'bearer' && (
                  <div className="space-y-2"><Label htmlFor={`rotate-${connection.id}`}>Rotate bearer token</Label><div className="flex gap-2"><Input id={`rotate-${connection.id}`} type="password" autoComplete="off" value={rotatingTokens[connection.id] ?? ''} onChange={(event) => setRotatingTokens((current) => ({ ...current, [connection.id]: event.target.value }))} /><Button variant="outline" disabled={isBusy || !rotatingTokens[connection.id]?.trim()} onClick={() => rotateToken(connection)}>Update</Button></div></div>
                )}
                <div className="flex justify-end"><Button variant="ghost" className="text-destructive" disabled={isBusy} onClick={() => removeConnection(connection)}><Trash2 className="mr-1.5 h-4 w-4" />Remove</Button></div>
              </div>
            )}
          </Card>
        )
      })}
    </div>
  )
}
