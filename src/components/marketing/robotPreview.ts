export const parts = {
  shell: { label: 'Shell', choices: ['Mint', 'Lilac', 'Apricot'] },
  head: { label: 'Head shape', choices: ['Rounded', 'Boxy', 'Capsule'] },
  accessory: { label: 'Head accessory', choices: ['Calendar tabs', 'Antenna', 'None'] },
  face: { label: 'Eyes', choices: ['Curious', 'Sleepy', 'Cheerful', 'Stern', 'Angry'] },
}
export const defaults = { shell: 'Mint', head: 'Rounded', accessory: 'Calendar tabs', face: 'Curious' }
export const keys = Object.keys(parts) as Array<keyof typeof parts>

export function readRobotPreview(raw: string | null): typeof defaults {
  try {
    const saved: Record<string, unknown> | null = JSON.parse(raw ?? 'null')
    if (!saved) return defaults
    const resolved = { ...defaults }
    for (const key of keys) {
      const value = saved[key]
      if (typeof value === 'string' && parts[key].choices.includes(value)) resolved[key] = value
    }
    return resolved
  } catch {
    return defaults
  }
}

export function chooseRobotPart(selection: typeof defaults, key: keyof typeof parts, value: string) {
  return parts[key].choices.includes(value) ? { ...selection, [key]: value } : selection
}
