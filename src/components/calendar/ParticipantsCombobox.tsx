'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { X } from 'lucide-react'

export type SelectedContact = {
  id: string
  name: string
  email: string | null
}

interface ParticipantsComboboxProps {
  value: SelectedContact[]
  onChange: (contacts: SelectedContact[]) => void
}

type ContactResult = {
  id: string
  name: string
  email: string | null
}

export function ParticipantsCombobox({ value, onChange }: ParticipantsComboboxProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ContactResult[]>([])
  const [isOpen, setIsOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const search = useCallback(async (q: string) => {
    if (q.length < 2) {
      setResults([])
      setIsOpen(false)
      return
    }
    setLoading(true)
    try {
      const res = await fetch(`/api/contacts?q=${encodeURIComponent(q)}`, { credentials: 'include' })
      if (!res.ok) return
      const data = await res.json()
      const contacts: ContactResult[] = (data.contacts ?? []).map((c: Record<string, unknown>) => ({
        id: c.id as string,
        name: c.name as string,
        email: (c.email as string) ?? null,
      }))
      // Filter out already-selected contacts
      const selectedIds = new Set(value.map(v => v.id))
      setResults(contacts.filter(c => !selectedIds.has(c.id)))
      setIsOpen(true)
    } catch {
      setResults([])
    } finally {
      setLoading(false)
    }
  }, [value])

  const handleInputChange = (val: string) => {
    setQuery(val)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => search(val), 300)
  }

  const addContact = (contact: ContactResult) => {
    onChange([...value, contact])
    setQuery('')
    setResults([])
    setIsOpen(false)
  }

  const removeContact = (id: string) => {
    onChange(value.filter(c => c.id !== id))
  }

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div ref={containerRef} className="space-y-2 relative">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map(contact => (
            <Badge key={contact.id} variant="secondary" className="gap-1 pr-1">
              {contact.name}
              {contact.email && <span className="text-muted-foreground text-[10px]">({contact.email})</span>}
              <button
                type="button"
                onClick={() => removeContact(contact.id)}
                className="ml-0.5 hover:bg-accent rounded-full p-0.5"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <Input
        value={query}
        onChange={(e) => handleInputChange(e.target.value)}
        placeholder="Search contacts..."
      />
      {isOpen && results.length > 0 && (
        <div className="absolute z-50 top-full mt-1 w-full bg-popover border border-border rounded-md shadow-md max-h-48 overflow-y-auto">
          {results.map(contact => (
            <button
              key={contact.id}
              type="button"
              onClick={() => addContact(contact)}
              className="w-full text-left px-3 py-2 text-sm hover:bg-accent transition-colors"
            >
              <span className="font-medium">{contact.name}</span>
              {contact.email && (
                <span className="text-muted-foreground ml-2 text-xs">{contact.email}</span>
              )}
            </button>
          ))}
        </div>
      )}
      {isOpen && loading && results.length === 0 && (
        <div className="absolute z-50 top-full mt-1 w-full bg-popover border border-border rounded-md shadow-md p-3 text-sm text-muted-foreground">
          Searching...
        </div>
      )}
    </div>
  )
}
