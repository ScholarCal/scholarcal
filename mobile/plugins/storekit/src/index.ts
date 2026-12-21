import { registerPlugin } from '@capacitor/core'
import type { ScholarCalStoreKitPlugin } from './definitions'

export * from './definitions'

export const ScholarCalStoreKit = registerPlugin<ScholarCalStoreKitPlugin>('ScholarCalStoreKit')
