'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Mail, Star, Paperclip, RefreshCw } from 'lucide-react'

type InboxMessage = {
  id: string
  from_email: string
  from_name: string | null
  subject: string | null
  snippet: string
  received_at: string
  is_read: boolean
  is_starred: boolean
  has_attachments: boolean
  priority_score: number | null
  category: string | null
  ai_summary: string | null
}

export function InboxPanel() {
  const [messages, setMessages] = useState<InboxMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [filter, setFilter] = useState<string>('all')

  const loadMessages = () => {
    setLoading(true)
    const params = new URLSearchParams({ limit: '20' })
    if (filter === 'unread') params.set('is_read', 'false')
    if (filter !== 'all' && filter !== 'unread') params.set('category', filter)

    fetch(`/api/inbox?${params}`)
      .then(r => r.json())
      .then(data => setMessages(data.messages ?? []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }

  useEffect(() => { loadMessages() }, [filter])

  const handleSync = async (provider: 'google' | 'microsoft') => {
    setSyncing(true)
    await fetch('/api/inbox/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider }),
    }).catch(() => {})
    setSyncing(false)
    loadMessages()
  }

  const formatTime = (iso: string) => {
    const d = new Date(iso)
    const now = new Date()
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    }
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  }

  const priorityColor = (score: number | null) => {
    if (!score) return ''
    if (score >= 0.7) return 'border-l-red-500'
    if (score >= 0.4) return 'border-l-amber-500'
    return 'border-l-gray-300'
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" />
            Inbox
          </CardTitle>
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" disabled={syncing} onClick={() => handleSync('google')}>
              <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex gap-1 mt-2">
          {['all', 'unread', 'action_required', 'scheduling', 'marketing'].map(f => (
            <Button
              key={f}
              size="sm"
              variant={filter === f ? 'secondary' : 'ghost'}
              onClick={() => setFilter(f)}
              className="h-7 text-xs"
            >
              {f === 'all' ? 'All' : f === 'action_required' ? 'Action' : f.charAt(0).toUpperCase() + f.slice(1)}
            </Button>
          ))}
        </div>
      </CardHeader>

      <CardContent className="space-y-1 max-h-96 overflow-y-auto">
        {loading ? (
          <div className="space-y-2">
            {[1, 2, 3].map(i => <div key={i} className="h-16 bg-muted rounded animate-pulse" />)}
          </div>
        ) : messages.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">No messages</p>
        ) : messages.map(msg => (
          <div
            key={msg.id}
            className={`p-2 rounded border-l-2 hover:bg-muted/50 cursor-pointer ${
              priorityColor(msg.priority_score)
            } ${!msg.is_read ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1">
                  {msg.is_starred && <Star className="h-3 w-3 text-yellow-500 fill-yellow-500" />}
                  <span className={`text-sm truncate ${!msg.is_read ? 'font-semibold' : ''}`}>
                    {msg.from_name ?? msg.from_email}
                  </span>
                </div>
                <p className={`text-sm truncate ${!msg.is_read ? 'font-medium' : 'text-muted-foreground'}`}>
                  {msg.subject ?? '(no subject)'}
                </p>
                {msg.ai_summary ? (
                  <p className="text-xs text-muted-foreground truncate">{msg.ai_summary}</p>
                ) : (
                  <p className="text-xs text-muted-foreground truncate">{msg.snippet}</p>
                )}
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                <span className="text-xs text-muted-foreground">{formatTime(msg.received_at)}</span>
                <div className="flex gap-1">
                  {msg.has_attachments && <Paperclip className="h-3 w-3 text-muted-foreground" />}
                  {msg.category && (
                    <Badge variant="outline" className="text-[10px] px-1 py-0">
                      {msg.category === 'action_required' ? 'Action' : msg.category}
                    </Badge>
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
