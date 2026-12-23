# ScholarCal product updates

Only send a specific issue after Ethan approves that exact preview and audience. A hash is a content check, not permission. Test copies also require explicit approval.

## Before delivery

- Apply the reviewed 20261223113000_newsletter_delivery.sql migration through the normal release process. It permits offerless newsletters, allows an external test address and adds an issue/address uniqueness guard. Existing email_suppressions and the campaign unsubscribe endpoint already cover global opt-out. No account or security mail changes.
- Configure NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY and NEWSLETTER_POSTAL_ADDRESS in the operator environment or .env.local. Keep credentials and recipient files private. Use an approved physical mailing address. The preview placeholder cannot authorize delivery.
- Resend has verified `send.scholarcal.com`. Leave `NEWSLETTER_FROM` unset to use `ScholarCal <hello@send.scholarcal.com>`. To override it, set one display name and mailbox, for example `NEWSLETTER_FROM="ScholarCal News <updates@send.scholarcal.com>"`. Only `send.scholarcal.com` and `scholarcal.com` are allowed. Replies always go to the Zoho inbox `hello@scholarcal.com`. Changing From requires a fresh preview and approval.

## Optional future root-domain setup

Use `ScholarCal <hello@scholarcal.com>` only after Resend separately verifies `scholarcal.com` for sending. The default needs no root-domain DNS changes. Keep Zoho's root MX, root SPF and DKIM intact. Leave Resend inbound, click tracking and open tracking disabled. Compare these [DNS records](https://resend.com/docs/guides/dns/cloudflare) with the actual domain panel before adding them. Do not add another SPF record at the root.

| Host | Type | Value |
|---|---|---|
| send.scholarcal.com | MX | Priority 10, feedback-smtp.us-east-1.amazonses.com for US East. Copy the regional target from Resend. |
| send.scholarcal.com | TXT | `v=spf1 include:amazonses.com ~all` |
| resend._domainkey.scholarcal.com | TXT | Copy the entire unique public DKIM value shown for scholarcal.com in Resend. |

## Writing an issue

Copy `2026-12-update/issue.json` into a folder named for the new `id`. Use 3–60 lowercase letters, digits or hyphens. The month (YYYY-MM) is a display label. Set subject, preheader, headline, intro and 1–8 sections. Each section has a title, body and optional link. An optional CTA (`cta`) uses the same label and URL fields as a link. An optional signoff follows it. Only HTTPS links to scholarcal.com, discord.gg, testflight.apple.com, apps.apple.com and chromewebstore.google.com are accepted. The sender, postal address and unsubscribe controls are supplied separately.

Use `{first_name}` in the headline, intro or section bodies. For example, `Happy holidays {first_name}!` renders as “Happy holidays Alex!” or “Happy holidays!” when no usable name is available. Leave the token out of the subject and other fields. Test copies use the matching member’s name when available.

## Review

Run `npx tsx scripts/newsletter.ts prepare --issue docs/campaigns/newsletter/2026-12-update/issue.json` in the authorized environment. Omitting the verb also prepares. Read the private temporary directory's preview.html and preview.txt (Alex), fallback.html and fallback.txt (no name), and recipients.csv. Check the printed name and fallback counts, relay skips and SHA-256. The hash covers the rendered subject, sender, reply address, HTML, text and headers, with the literal `{first_name}` placeholder and PREVIEW standing in for the random unsubscribe token. Review the subject in issue.json. The separate approval code binds the content hash and issue ID to the mode (test mailbox or all), count and digest of the sorted recipient list. Keep test codes private because they include the address. Delivery refreshes membership and suppressions for both modes before checking the code. If the audience changes, prepare again and obtain fresh approval. Remove local recipient files when review is complete.

## Approved delivery only

Use the same command with `send` in place of `prepare` and append `--approve "<reviewed approval code>"`. For one eligible test mailbox include `--test-to <address>` on both commands. Tests have a separate ledger key per issue and content hash. Omitting that option selects the full audience. Test opt-outs are real global opt-outs. Apple private relay stays excluded pending registration and a reviewed code change.

Run one operator process at a time. It makes at most one request per second and stops on provider rejection or an unknown outcome. Compare the attempt ID with the ledger and Resend logs. Never clear a claim or automatically retry a sending, failed or uncertain row. A rerun skips claimed addresses. Each production issue ID has its own ledger even within the same month. Keep the ID stable when editing the same issue.
