# Namecheap DNS records to add — Resend verification for send.scholarcal.com

Namecheap → Domain List → scholarcal.com → Manage → Advanced DNS → Add New Record.
Namecheap hosts are **relative to scholarcal.com**, so enter the Host column exactly as shown
(do NOT append `.scholarcal.com` — Namecheap adds it).

| # | Type | Host | Value | TTL | Priority |
|---|------|------|-------|-----|----------|
| 1 | TXT Record | `resend._domainkey.send` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDZbugHMjGqloCfJDlJS3+Hl0QDvyxk5VpKdugavpaZdCcjvmcuo7ikL0ah9zQutXufoP88YrfLRn9RoVW97Fb6skL+FDsQ8Q3qDwHa73H2Lm02eIU3Aqw6ljRslp6byC3fJmmMW+dvveVb+bsx/aAO0obCtRBYch33Qh+4tFamlwIDAQAB` | Automatic | — |
| 2 | MX Record | `send.send` | `feedback-smtp.us-east-1.amazonses.com` | Automatic | 10 |
| 3 | TXT Record | `send.send` | `v=spf1 include:amazonses.com ~all` | Automatic | — |
| 4 | TXT Record | `_dmarc` | `v=DMARC1; p=none;` | Automatic | — |

Then: Resend → Domains → send.scholarcal.com → **Verify DNS Records**.

## Notes

- **Nothing existing is modified.** All four are new records. The current root SPF
  (`v=spf1 include:spf.privateemail.com ~all`) and the privateemail MX records are left
  untouched — record 3 lives on the `send.send` host, not the root.
- **Record 4 is the one exception worth understanding**: `_dmarc` is at the *root*, so it
  creates `_dmarc.scholarcal.com` and applies org-wide. `p=none` is monitor-only — it asks
  receivers to report but never to reject, so it cannot break mail. It is optional; skip it
  if you'd rather not touch the root at all.
- The DKIM value (record 1) is one long unbroken string. Paste it — do not retype.
- Propagation is usually minutes but Namecheap can take up to ~30 min.
