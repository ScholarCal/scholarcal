# Early-supporter thank-you campaign

Draft prepared September 15, 2026. Production delivery completed September 19, 2026.

From / Reply-To: `ScholarCal <hello@scholarcal.com>`

Subject: **A thank-you gift: two months of ScholarCal on us**

Preheader: Two months on us. Thank you for being here early.

## Historical evidence

The earliest recovered campaign request is August 4, 2026 at 16:32:44.898 UTC (12:32 p.m. Eastern), in local task `019fcd89-d888-70a2-bf03-45371995c455`. It requested promotional emails to existing users, separately from cold outreach. The sender/setup follow-up is in **search-assistant-defects**, task `01a06926-9d17-7032-bd4e-5b28cb41468a`, whose imported history was saved September 3; that import timestamp is not evidence of the original conversation date.

Agent-memory initially could not resolve the configured Tailscale hub. On retry September 15, the Pop!_OS hub was reachable and the project brief and campaign search completed. The search returned related session summaries but no earlier two-month gift offer; the dated campaign evidence above comes from locally saved task history.

Read-only Supabase Auth admin enumeration on September 15 returned 33 current accounts. Of these, 19 have creation timestamps before the August 4 request; two more were created later August 4, for 21 by day's end. There are 14 additional surviving accounts since the request (12 since the end of August 4). These totals include owner/testing accounts and do not reconstruct deleted accounts. They are not counts of eligible marketing recipients.

## Confirmed offer (supersedes the earlier automatic gift)

- Two months of Pro after the user accepts through Stripe-hosted checkout and supplies a payment method; then automatic renewal at $3.99 USD/month plus applicable tax, unless canceled.
- No enrollment, grant, or card charge just because someone receives or opens the email. Acceptance must be explicit and authenticated.
- The claim window lasts one full calendar month from the send date. For this delivery, offers expire October 19, 2026 at 11:59 p.m. EDT.
- The sign-off is “Thanks for being part of the future”.
- Send through the actual Google Workspace Gmail mailbox hello@scholarcal.com, with Reply-To set to the same address. Do not impersonate this address through a personal mailbox.
- The Chrome extension is described as coming soon until its public listing is verified; the email does not link to an unavailable listing.

## Files

`email.html` is a placeholder-free sample preview addressed to Ethan. `email.template.html` and `email.txt` are the source templates used by the validated composer; raw templates must never be sent without substitution.

Required substitutions: RECIPIENT_NAME, ACCEPT_OFFER_URL, UNSUBSCRIBE_URL, OFFER_EXPIRY_DATE. Escape all substitutions appropriately; do not send unresolved fields. Use stored profile names rather than deriving names from addresses.

The fixed audience excludes the five owner-supplied review/test addresses, the business sender, the owner account, obvious example-domain verification accounts, and active subscriptions. The audience is an existing-user campaign, separate from cold outreach; suppression remains global and is checked immediately before delivery.

The production account roster contained 40 accounts on September 19. The fixed audience contained 30 eligible recipients after owner, testing, example-domain, active-subscriber, and global-suppression checks.

`scripts/sendEarlySupporterCampaign.ts` is dry-run by default. Live delivery requires `--send`, claims each ledger row before one Gmail API attempt, and records ambiguous provider failures as `uncertain` so they are never blindly retried. The `hello@scholarcal.com` Gmail scope and refresh flow were verified immediately before delivery.

The public logo bytes were checked against latest origin/main and match the human animator’s replacement. The historical agent-orbit asset URL was retained by that replacement.

## Delivery evidence

- Thirty individual messages were sent through `hello@scholarcal.com` between 17:12:45 and 17:13:39 UTC on September 19, 2026.
- The final ledger contains 30 `sent` rows with Gmail provider message IDs and timestamps, plus three excluded `skipped` rows. It contains no `prepared`, `failed`, or `uncertain` rows.
- All 30 offer links reached the authenticated offer flow, and all 30 unsubscribe links reached the non-mutating confirmation page before delivery.
- The live Stripe Pro price was verified at $3.99 USD/month. An active customer-portal configuration allows payment-method changes, invoice history, and cancellation at period end, including cancellation during the trial before the first charge.
- No offer had been redeemed at the completion audit. Receiving or opening the email does not grant a trial or create a subscription.

## Release status

Campaign behavior shipped through PR #2, and the delivery-ledger reconciliation and Gmail refresh ordering shipped through PR #3. Both production Vercel deployments completed successfully. The Chrome extension remains described as coming soon because its public listing has not been verified.
