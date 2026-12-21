import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { EMAIL_TASK_PRESETS } from './emailTaskPresets'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('Email tasks placement (MAIL-016)', () => {
  it('TC-MAIL-016-01: every preset reads and changes the inbox, so the whole menu is inbox-beta', () => {
    expect(EMAIL_TASK_PRESETS.map((preset) => preset.id)).toEqual(['archive_read', 'mark_read', 'delete_junk'])
  })

  it('TC-MAIL-016-02: the main sidebar no longer renders Email tasks', () => {
    const sidebar = read('../Sidebar.tsx')
    expect(sidebar).not.toMatch(/import \{ EmailTasksMenu \}/)
    expect(sidebar).not.toContain('<EmailTasksMenu')
  })

  it('TC-MAIL-016-03: Settings → Integrations renders it as Inbox (beta), still hidden without the inbox beta', () => {
    expect(read('../settings/IntegrationsSettings.tsx')).toContain('<EmailTasksMenu />')
    const menu = read('./EmailTasksMenu.tsx')
    expect(menu).toContain('Inbox (beta)')
    expect(menu).toContain('fetchInboxBetaFlag()')
    expect(menu).toContain('if (!inboxBeta) return null')
  })
})
