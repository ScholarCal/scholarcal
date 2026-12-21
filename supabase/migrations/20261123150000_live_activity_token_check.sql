-- NTF-021: the original token check used the regex bound {16,512}. PostgreSQL
-- allows a repetition count of at most 255, so the check raised 2201B
-- ("invalid repetition count(s)") on every insert and no iPhone could ever
-- register a Live Activity token. The length is now checked separately.
alter table if exists public.live_activity_tokens
  drop constraint if exists live_activity_tokens_token_check;

do $$
begin
  if to_regclass('public.live_activity_tokens') is not null then
    alter table public.live_activity_tokens
      add constraint live_activity_tokens_token_check
      check (length(token) between 16 and 512 and token ~ '^[0-9a-f]+$');
  end if;
end $$;
