import { AI_DATA_RECIPIENTS } from '../../../lib/privacy/aiDisclosure'

/** The companies that get data for AI features, and what each one gets (IOS-028). */
export function AiRecipients() {
  return <dl className="ai-recipients">
    {AI_DATA_RECIPIENTS.map((company) => <div key={company.name}><dt>{company.name}</dt><dd>{company.receives}</dd></div>)}
  </dl>
}
