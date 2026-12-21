import { z } from 'zod'

export const backgroundSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('preset'), preset: z.enum(['default', 'aurora', 'forest', 'lake']) }).strict(),
  z.object({ type: z.literal('custom'), data: z.string().max(2_800_000).regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/) }).strict(),
])
export type Background = z.infer<typeof backgroundSchema>
export const DEFAULT_BACKGROUND: Background = { type: 'preset', preset: 'default' }

/** Account-level appearance switches, separate from the image so the extension's PUT contract is unchanged. */
export const appearanceSettingsSchema = z.object({ show_in_apps: z.boolean() }).strict()
export type AppearanceSettings = z.infer<typeof appearanceSettingsSchema>
