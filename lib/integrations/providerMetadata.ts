export type ProviderMetadataMapping = {
  googleColorId?: string
  microsoftCategory?: string
  reminderMinutes: number[]
  warnings: string[]
}

const GOOGLE_EVENT_COLORS = [
  ['1', '#7986cb'], ['2', '#33b679'], ['3', '#8e24aa'], ['4', '#e67c73'],
  ['5', '#f6c026'], ['6', '#f5511d'], ['7', '#039be5'], ['8', '#616161'],
  ['9', '#3f51b5'], ['10', '#0b8043'], ['11', '#d60000'],
] as const

const NAMED_COLORS = [
  ['Red', '#ef4444'], ['Orange', '#f97316'], ['Yellow', '#eab308'],
  ['Green', '#22c55e'], ['Blue', '#3b82f6'], ['Purple', '#a855f7'],
  ['Gray', '#6b7280'],
] as const

function parseHex(value: string): [number, number, number] | null {
  const normalized = value.trim().toLowerCase()
  const expanded = /^#[0-9a-f]{3}$/.test(normalized)
    ? `#${normalized[1]}${normalized[1]}${normalized[2]}${normalized[2]}${normalized[3]}${normalized[3]}`
    : normalized
  if (!/^#[0-9a-f]{6}$/.test(expanded)) return null
  return [
    Number.parseInt(expanded.slice(1, 3), 16),
    Number.parseInt(expanded.slice(3, 5), 16),
    Number.parseInt(expanded.slice(5, 7), 16),
  ]
}

function nearest<T extends readonly (readonly [string, string])[]>(
  palette: T,
  requested: [number, number, number],
): T[number] {
  return palette.reduce((best, entry) => {
    const rgb = parseHex(entry[1])!
    const bestRgb = parseHex(best[1])!
    const distance = (rgb[0] - requested[0]) ** 2 + (rgb[1] - requested[1]) ** 2 + (rgb[2] - requested[2]) ** 2
    const bestDistance = (bestRgb[0] - requested[0]) ** 2 + (bestRgb[1] - requested[1]) ** 2 + (bestRgb[2] - requested[2]) ** 2
    return distance < bestDistance ? entry : best
  }, palette[0])
}

export function mapProviderMetadata(input: {
  provider: 'google' | 'microsoft' | 'caldav'
  color?: string | null
  reminderMinutes?: number[]
}): ProviderMetadataMapping {
  const warnings: string[] = []
  const reminderMinutes = Array.from(new Set((input.reminderMinutes ?? [])
    .filter((minutes) => Number.isInteger(minutes) && minutes > 0 && minutes <= 40_320)))
    .sort((a, b) => a - b)

  const result: ProviderMetadataMapping = { reminderMinutes, warnings }
  if (input.provider === 'microsoft' && reminderMinutes.length > 1) {
    warnings.push('Microsoft supports one event reminder; the closest reminder was mapped.')
  }

  if (!input.color) return result
  if (input.provider === 'caldav') return result
  const requested = parseHex(input.color)
  if (!requested) {
    warnings.push(`Provider color was not mapped because "${input.color}" is not a supported hex color.`)
    return result
  }

  if (input.provider === 'google') {
    const [id, hex] = nearest(GOOGLE_EVENT_COLORS, requested)
    result.googleColorId = id
    if (hex.toLowerCase() !== input.color.toLowerCase()) {
      warnings.push(`Google mapped ${input.color} to its nearest event color ${hex}.`)
    }
  } else {
    const [name, hex] = nearest(NAMED_COLORS, requested)
    result.microsoftCategory = `ScholarCal ${name}`
    if (hex.toLowerCase() !== input.color.toLowerCase()) {
      warnings.push(`Outlook mapped ${input.color} to the ScholarCal ${name} category.`)
    }
  }

  return result
}
