import { registerPlugin } from '@capacitor/core'
import type { ScholarCalMeetingRecorderPlugin } from './definitions'

export * from './definitions'

export const ScholarCalMeetingRecorder = registerPlugin<ScholarCalMeetingRecorderPlugin>('ScholarCalMeetingRecorder')
