'use client'

import { useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { AlertTriangle, Info, Check, X } from 'lucide-react'

type Suggestion = {
  id: string
  type: string
  title: string
  description: string | null
  severity: string
  suggested_action: Record<string, unknown> | null
}

export function SuggestionCard({
  suggestion,
  onAction,
}: {
  suggestion: Suggestion
  onAction?: (id: string, action: 'accept' | 'dismiss') => void
}) {
  const [acting, setActing] = useState(false)

  const handleAction = async (action: 'accept' | 'dismiss') => {
    setActing(true)
    try {
      await fetch('/api/suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: suggestion.id, action }),
      })
      onAction?.(suggestion.id, action)
    } finally {
      setActing(false)
    }
  }

  const icon = suggestion.severity === 'critical'
    ? <AlertTriangle className="h-4 w-4 text-red-500" />
    : suggestion.severity === 'warning'
    ? <AlertTriangle className="h-4 w-4 text-amber-500" />
    : <Info className="h-4 w-4 text-blue-400" />

  return (
    <Card className="border-l-4" style={{
      borderLeftColor: suggestion.severity === 'critical' ? '#ef4444' :
        suggestion.severity === 'warning' ? '#f59e0b' : '#60a5fa'
    }}>
      <CardContent className="py-3 px-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2 flex-1">
            {icon}
            <div>
              <p className="text-sm font-medium">{suggestion.title}</p>
              {suggestion.description && (
                <p className="text-xs text-muted-foreground mt-0.5">{suggestion.description}</p>
              )}
            </div>
          </div>
          <div className="flex gap-1 shrink-0">
            {suggestion.suggested_action && (
              <Button
                size="sm"
                variant="outline"
                disabled={acting}
                onClick={() => handleAction('accept')}
                className="h-7 px-2"
              >
                <Check className="h-3 w-3 mr-1" />
                Fix
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={acting}
              onClick={() => handleAction('dismiss')}
              className="h-7 px-2"
            >
              <X className="h-3 w-3" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
