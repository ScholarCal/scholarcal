'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Check, Filter } from 'lucide-react'

interface FilterOption {
  value: string
  label: string
}

interface FilterPopoverProps {
  label: string
  options: FilterOption[]
  /** Currently selected value(s). 'all' means nothing filtered. */
  value: string
  onChange: (value: string) => void
  /** Show active filter count badge */
  showBadge?: boolean
}

export function FilterPopover({ label, options, value, onChange, showBadge = true }: FilterPopoverProps) {
  const [open, setOpen] = useState(false)
  const isFiltered = value !== 'all'

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5 relative">
          <Filter className="h-3.5 w-3.5" />
          {label}
          {showBadge && isFiltered && (
            <span className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-primary text-primary-foreground text-[10px] flex items-center justify-center font-medium">
              1
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-48 p-1" align="end">
        <div className="space-y-0.5">
          {[{ value: 'all', label: `All ${label.toLowerCase()}` }, ...options].map((option) => (
            <button
              key={option.value}
              type="button"
              className="w-full flex items-center gap-2 px-2 py-1.5 text-sm rounded-sm hover:bg-accent transition-colors text-left"
              onClick={() => {
                onChange(option.value)
                setOpen(false)
              }}
            >
              <span className="w-4 flex items-center justify-center shrink-0">
                {value === option.value && <Check className="h-3.5 w-3.5 text-primary" />}
              </span>
              {option.label}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

// ── Multi-select provider filter ─────────────────────────────────────────────

interface ProviderFilterOption {
  value: string
  label: string
  color: string
}

const PROVIDER_OPTIONS: ProviderFilterOption[] = [
  { value: 'local', label: 'Local', color: '#3b82f6' },
  { value: 'google', label: 'Google', color: '#4285F4' },
  { value: 'canvas', label: 'Canvas', color: '#E66000' },
  { value: 'microsoft', label: 'Microsoft', color: '#00A4EF' },
]

interface ProviderFilterPopoverProps {
  /** Set of enabled provider values. Empty set = all. */
  enabledProviders: Set<string>
  onChange: (providers: Set<string>) => void
}

export function ProviderFilterPopover({ enabledProviders, onChange }: ProviderFilterPopoverProps) {
  const [open, setOpen] = useState(false)
  const allSelected = enabledProviders.size === 0

  const toggleProvider = (provider: string) => {
    const next = new Set(enabledProviders)
    if (next.has(provider)) {
      next.delete(provider)
    } else {
      next.add(provider)
    }
    // If all selected, clear to mean "all"
    if (next.size === PROVIDER_OPTIONS.length) {
      onChange(new Set())
    } else {
      onChange(next)
    }
  }

  const selectAll = () => {
    onChange(new Set())
  }

  const activeCount = allSelected ? 0 : enabledProviders.size

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5 relative">
          <Filter className="h-3.5 w-3.5" />
          Sources
          {activeCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-primary text-primary-foreground text-[10px] flex items-center justify-center font-medium">
              {activeCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-48 p-1" align="end">
        <div className="space-y-0.5">
          <button
            type="button"
            className="w-full flex items-center gap-2 px-2 py-1.5 text-sm rounded-sm hover:bg-accent transition-colors text-left"
            onClick={selectAll}
          >
            <span className="w-4 flex items-center justify-center shrink-0">
              {allSelected && <Check className="h-3.5 w-3.5 text-primary" />}
            </span>
            All sources
          </button>
          {PROVIDER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="w-full flex items-center gap-2 px-2 py-1.5 text-sm rounded-sm hover:bg-accent transition-colors text-left"
              onClick={() => toggleProvider(opt.value)}
            >
              <span className="w-4 flex items-center justify-center shrink-0">
                {(allSelected || enabledProviders.has(opt.value)) && (
                  <Check className="h-3.5 w-3.5" style={{ color: opt.color }} />
                )}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: opt.color }} />
                {opt.label}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
