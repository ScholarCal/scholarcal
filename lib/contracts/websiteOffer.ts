import { credits, taskOffer, type Offer } from './offer'

export function websiteOffer(
  recipient_user_id: string,
  task: string,
  reward: string,
  previous?: Offer | null
) {
  return taskOffer(
    recipient_user_id,
    {
      task,
      deliverable: 'Website (SCHOLARCAL-SITE-V1)',
      return_method: 'report_text',
      reward_credits: credits(reward),
    },
    previous
  )
}

export function offerError(code: string) {
  if (code === 'CONSENT_REQUIRED')
    return 'This contact hasn’t allowed task offers from you. Ask them to open Contracts → Contact permissions and choose Allow task offers next to your name.'
  if (code === 'ACADEMIC_INTEGRITY')
    return 'Ask for study help or a draft for review. Graded work and exams must be your own.'
  return 'Could not send the offer. Check your brief and try again.'
}
