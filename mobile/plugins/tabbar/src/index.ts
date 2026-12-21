import { registerPlugin } from '@capacitor/core'
import type { ScholarCalTabBarPlugin } from './definitions'

export * from './definitions'

export const ScholarCalTabBar = registerPlugin<ScholarCalTabBarPlugin>('ScholarCalTabBar')
