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
  approved_text text,
  approved_text_sha256 text,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'approved' or (approved_by is not null and approved_text = text and approved_text_sha256 is not null))
);
alter table public.ai_reply_drafts enable row level security;
-- No policies: only the server (secret key) may read or write. Browser access is denied.
