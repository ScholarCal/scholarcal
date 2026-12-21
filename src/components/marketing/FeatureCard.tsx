import type { LucideIcon } from 'lucide-react'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { cn } from '@/lib/utils'

interface FeatureCardProps {
  icon: LucideIcon
  title: string
  description: string
  accent?: 'blue' | 'purple' | 'green' | 'gold'
  className?: string
}

const ACCENT_CLASSES = {
  blue: 'border-[#4F8CFF]/25 bg-[#4F8CFF]/10 text-[#77A7FF]',
  purple: 'border-[#8B5CF6]/25 bg-[#8B5CF6]/10 text-[#A78BFA]',
  green: 'border-[#22C55E]/25 bg-[#22C55E]/10 text-[#4ADE80]',
  gold: 'border-[#C89B3C]/25 bg-[#C89B3C]/10 text-[#E4BD68]',
} as const

export function FeatureCard({
  icon: Icon,
  title,
  description,
  accent = 'blue',
  className,
}: FeatureCardProps) {
  return (
    <Card className={cn('marketing-feature-card group overflow-hidden', className)}>
      <CardHeader>
        <div
          className={cn(
            'mb-3 flex h-11 w-11 items-center justify-center rounded-xl border transition-transform duration-300 group-hover:-translate-y-0.5',
            ACCENT_CLASSES[accent],
          )}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <CardTitle className="text-lg">{title}</CardTitle>
        <CardDescription className="leading-relaxed">{description}</CardDescription>
      </CardHeader>
    </Card>
  )
}
