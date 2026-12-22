-- ADDITIVE, NOT APPLIED. Requires owner authorisation. AI drafts stay off until the owner approves.
create table if not exists public.ai_reply_drafts (
  id uuid primary key default gen_random_uuid(),
  conversation_ref text not null check (length(conversation_ref) <= 200),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  author text not null default 'ai' check (author = 'ai'),
  text text not null check (length(text) <= 1500),
  sources text[] not null default '{}',
  revision integer not null default 1,
  created_by uuid not null,
  edited_by uuid,
  approved_by uuid,
  rejected_by uuid,
  approved_text text,
  approved_text_sha256 text,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'approved' or (approved_by is not null and approved_text = text and approved_text_sha256 is not null)),
  check (status <> 'rejected' or rejected_by is not null)
);
alter table public.ai_reply_drafts enable row level security;
-- No policies: only the server (secret key) may read or write. Browser access is denied.
revoke all on public.ai_reply_drafts from anon, authenticated, public;

-- Rejected is terminal; author and creator never change.
create or replace function public.ai_reply_drafts_guard() returns trigger language plpgsql as $$
begin
  if old.status = 'rejected' and new.status <> 'rejected' then raise exception 'rejected drafts are terminal'; end if;
  if new.author <> old.author or new.created_by <> old.created_by then raise exception 'immutable draft fields'; end if;
  return new;
end $$;
drop trigger if exists ai_reply_drafts_guard on public.ai_reply_drafts;
create trigger ai_reply_drafts_guard before update on public.ai_reply_drafts for each row execute function public.ai_reply_drafts_guard();
