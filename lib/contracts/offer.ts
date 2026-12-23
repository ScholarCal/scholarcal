export type OfferTerms = {
  task: string
  deliverable: string
  return_method: 'report_text' | 'link'
  reward_credits: number | null
}
export type Offer = ReturnType<typeof taskOffer>

/** An unchanged resend keeps its request id, so ScholarCal records it once. An edit is a new offer. */
export function taskOffer(
  recipient_user_id: string,
  terms: OfferTerms,
  previous?: { contract_request_id: string; recipient_user_id: string; terms: OfferTerms } | null
) {
  const retry =
    previous?.recipient_user_id === recipient_user_id &&
    (Object.keys(terms) as (keyof OfferTerms)[]).every((key) => previous.terms[key] === terms[key])
  return {
    contract_request_id: retry ? previous.contract_request_id : crypto.randomUUID(),
    recipient_user_id,
    terms: {
      ...terms,
      limits: { no_spending: true, no_sending_mail: true, no_deleting: true, ask_before_out_of_scope: true },
    },
  }
}
export const credits = (value: string) => (value === '' ? null : Number(value))
