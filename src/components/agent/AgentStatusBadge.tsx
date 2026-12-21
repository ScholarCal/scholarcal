'use client'

import { Badge } from '@/components/ui/badge'
import { Bot, Loader2 } from 'lucide-react'

export function AgentStatusBadge({
  status,
  targetName,
}: {
  status: 'negotiating' | 'agreed' | 'declined' | 'expired' | 'idle'
  targetName?: string
}) {
  if (status === 'idle') return null

  const config = {
    negotiating: {
      label: `Negotiating with ${targetName ?? 'contact'}'s AI...`,
      variant: 'secondary' as const,
      icon: <Loader2 className="h-3 w-3 animate-spin" />,
    },
    agreed: {
      label: 'Meeting agreed',
      variant: 'default' as const,
      icon: <Bot className="h-3 w-3" />,
    },
    declined: {
      label: 'Meeting declined',
      variant: 'destructive' as const,
      icon: <Bot className="h-3 w-3" />,
    },
    expired: {
      label: 'Negotiation expired',
      variant: 'outline' as const,
      icon: <Bot className="h-3 w-3" />,
    },
  }[status]

  return (
    <Badge variant={config.variant} className="gap-1">
      {config.icon}
      <span className="text-xs">{config.label}</span>
    </Badge>
  )
}
