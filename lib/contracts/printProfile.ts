import { z } from 'zod'
import { MATERIALS } from './print'

/** What a printer's owner keeps in stock. Contacts see it only while they may send that owner offers. */
export const printProfile = z
  .object({
    materials: z
      .array(z.enum(MATERIALS))
      .max(MATERIALS.length)
      .refine((list) => new Set(list).size === list.length),
    color_days: z.number().int().min(0).max(30),
  })
  .strict()
export type PrintProfile = z.infer<typeof printProfile>
export type PrintProfiles = { own: PrintProfile | null; contacts: (PrintProfile & { user_id: string })[] }
