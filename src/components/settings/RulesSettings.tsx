'use client'

import { useEffect, useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Plus, Trash2, Shield } from 'lucide-react'

type Rule = {
  id: string
  rule_text: string
  parsed_condition: Record<string, unknown>
  enabled: boolean
  priority: number
  created_at: string
}

export function RulesSettings() {
  const [rules, setRules] = useState<Rule[]>([])
  const [loading, setLoading] = useState(true)
  const [newRule, setNewRule] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchRules = useCallback(async () => {
    try {
      const res = await fetch('/api/rules')
      if (res.ok) {
        const data = await res.json()
        setRules(data.rules)
      }
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchRules() }, [fetchRules])

  const handleAdd = async () => {
    if (!newRule.trim()) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rule_text: newRule.trim() }),
      })
      if (!res.ok) {
        const data = await res.json()
        setError(data.error ?? 'Failed to add rule')
        return
      }
      setNewRule('')
      fetchRules()
    } catch {
      setError('Network error')
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async (id: string, enabled: boolean) => {
    await fetch(`/api/rules/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    })
    setRules(prev => prev.map(r => r.id === id ? { ...r, enabled } : r))
  }

  const handleDelete = async (id: string) => {
    await fetch(`/api/rules/${id}`, { method: 'DELETE' })
    setRules(prev => prev.filter(r => r.id !== id))
  }

  const conditionLabel = (cond: Record<string, unknown>): string => {
    switch (cond.type) {
      case 'time_constraint': {
        const parts: string[] = []
        if (cond.not_before) parts.push(`Not before ${cond.not_before}`)
        if (cond.not_after) parts.push(`Not after ${cond.not_after}`)
        return parts.join(', ') || 'Time constraint'
      }
      case 'day_constraint':
        return `Blocked days: ${(cond.blocked_days as number[])?.map(d => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ')}`
      case 'buffer_time':
        return `${cond.buffer_minutes}min buffer`
      case 'conferencing_default':
        return `Default: ${cond.conferencing_type}`
      case 'duration_limit':
        return `Max ${cond.max_duration_minutes}min`
      default:
        return 'Custom rule'
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium flex items-center gap-2">
          <Shield className="h-5 w-5" /> AI Rules
        </h3>
        <p className="text-sm text-muted-foreground mt-1">
          Define rules that the AI assistant must follow when scheduling events and executing actions.
          Write rules in natural language — they&apos;ll be automatically parsed.
        </p>
      </div>

      {/* Add rule input */}
      <div className="flex gap-2">
        <Input
          placeholder='e.g. "Never schedule before 9am" or "Always add Teams to work meetings"'
          value={newRule}
          onChange={e => setNewRule(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleAdd()}
          className="flex-1"
        />
        <Button onClick={handleAdd} disabled={saving || !newRule.trim()} size="sm">
          <Plus className="h-4 w-4 mr-1" /> Add
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}

      {/* Rules list */}
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading rules...</p>
      ) : rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rules defined yet. Add your first rule above.</p>
      ) : (
        <div className="space-y-2">
          {rules.map(rule => (
            <div key={rule.id} className="border rounded-lg p-3 flex items-center gap-3">
              <Switch
                checked={rule.enabled}
                onCheckedChange={checked => handleToggle(rule.id, checked)}
              />
              <div className="flex-1 min-w-0">
                <p className={`text-sm font-medium ${!rule.enabled ? 'text-muted-foreground line-through' : ''}`}>
                  {rule.rule_text}
                </p>
                <p className="text-xs text-muted-foreground">{conditionLabel(rule.parsed_condition)}</p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-destructive shrink-0"
                onClick={() => handleDelete(rule.id)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
