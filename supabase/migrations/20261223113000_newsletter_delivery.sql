-- Keep the existing service-only ledger and token lookup. Only test mail
-- can address a non-member. Other campaigns still require an offer.
begin;
alter table public.campaign_email_recipients
  alter column offer_id drop not null,
  alter column user_id drop not null;
alter table public.campaign_email_recipients drop constraint if exists campaign_delivery_identity;
alter table public.campaign_email_recipients add constraint campaign_delivery_identity check (
  (offer_id is not null or campaign_key like 'newsletter:%')
  and (user_id is not null or campaign_key like 'newsletter:test:%')
);
create unique index if not exists newsletter_issue_email
  on public.campaign_email_recipients (campaign_key, email_normalized)
  where campaign_key like 'newsletter:%';
commit;
