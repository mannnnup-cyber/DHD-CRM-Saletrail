-- WP-SOCIAL-02. Additive only; depends on 20261018000100_brightbean_content_studio.sql.
-- Safely repeatable: every statement is idempotent AND every same-named pre-existing object is
-- verified to have the expected shape (RAISE EXCEPTION otherwise; the single transaction rolls back,
-- nothing partial). Nothing here drops, truncates, deletes or alters objects this migration did not
-- create, and no existing row is ever touched. Compatible partial state is completed.
-- Draft-only content-pack importer: a durable mapping of pack/post/variant -> one local draft, an
-- import-run ledger, one transactional import function and one read-only status function.
-- No provider call, approval, schedule or image bytes are ever involved. Browser roles have no
-- access (RLS enabled with no policies, privileges revoked); the server validates the Auth identity
-- first and the functions re-check canonical role and persisted workspace membership.
begin;

-- Prerequisite check: the studio tables/function from 20261018000100 must exist with the columns used here.
do $$ declare t text; c text; spec jsonb:='{
 "social_workspaces":["id","accounts"],"social_posts":["id","workspace_id","created_by","version","snapshot","fingerprint","state","scheduled_at","updated_at"],
 "social_revisions":["post_id","version","snapshot","fingerprint","actor_id","created_at"],"social_approvals":["id","post_id","version","decision"],
 "social_audit":["workspace_id","post_id","actor_id","event","details"],"user_profiles":["id"]}'::jsonb;
begin
 foreach t in array array['social_workspaces','social_posts','social_revisions','social_approvals','social_audit','user_profiles'] loop
  if to_regclass('public.'||t) is null then raise exception 'social_import_migration_prerequisite_missing: table public.% not found; apply 20261018000100_brightbean_content_studio.sql first',t; end if;
  for c in select jsonb_array_elements_text(spec->t) loop
   if not exists(select 1 from pg_attribute where attrelid=('public.'||t)::regclass and attname=c and attnum>0 and not attisdropped) then
    raise exception 'social_import_migration_prerequisite_missing: column public.%.% not found; the studio schema is incompatible',t,c; end if;
  end loop;
 end loop;
 if to_regprocedure('public.social_require_actor(uuid,uuid,boolean)') is null then
  raise exception 'social_import_migration_prerequisite_missing: function public.social_require_actor(uuid,uuid,boolean) not found; apply 20261018000100_brightbean_content_studio.sql first'; end if;
end $$;

create table if not exists public.social_import_runs (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.social_workspaces(id),
 request_id uuid not null, pack_id text not null check(pack_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$'),
 pack_version integer not null check(pack_version between 1 and 1000000), actor_id uuid not null references public.user_profiles(id),
 counts jsonb not null, results jsonb not null, created_at timestamptz not null default now(),
 unique(workspace_id,request_id)
);
create table if not exists public.social_import_map (
 workspace_id uuid not null references public.social_workspaces(id),
 pack_id text not null check(pack_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$'),
 post_id text not null check(post_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$'),
 variant_id text not null check(variant_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$'),
 draft_id uuid not null references public.social_posts(id), pack_version integer not null check(pack_version between 1 and 1000000),
 content_fingerprint text not null check(content_fingerprint ~ '^[0-9a-f]{64}$'), platform text not null check(platform in ('instagram','facebook')),
 account_id uuid not null, proposed_at timestamptz,
 -- Pending-media descriptor (path, hash, size, dimensions, alt). Metadata only: never image bytes.
 asset jsonb not null check(jsonb_typeof(asset)='object' and octet_length(asset::text)<=4000),
 -- Draft revision/fingerprint as written by the importer; any later difference means a person edited it.
 draft_version integer not null, draft_fingerprint text not null,
 imported_by uuid not null references public.user_profiles(id), last_run_id uuid references public.social_import_runs(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(workspace_id,pack_id,post_id,variant_id), unique(draft_id)
);

-- Shape verification of import tables that may already exist (from this migration run earlier, even partially).
-- Required columns (name, type, nullability), primary/unique keys, foreign keys, check constraints and
-- absence of RLS policies must match; extra columns from later additive migrations are tolerated.
do $$ declare t text; exp text[]; act text[]; missing text[]; r record; oid_ oid;
begin
 for t,exp in select * from (values
  ('social_import_runs',array['id uuid not null','workspace_id uuid not null','request_id uuid not null','pack_id text not null','pack_version integer not null','actor_id uuid not null','counts jsonb not null','results jsonb not null','created_at timestamp with time zone not null']),
  ('social_import_map',array['workspace_id uuid not null','pack_id text not null','post_id text not null','variant_id text not null','draft_id uuid not null','pack_version integer not null','content_fingerprint text not null','platform text not null','account_id uuid not null','proposed_at timestamp with time zone','asset jsonb not null','draft_version integer not null','draft_fingerprint text not null','imported_by uuid not null','last_run_id uuid','created_at timestamp with time zone not null','updated_at timestamp with time zone not null'])) v(tbl,cols)
 loop
  oid_:=('public.'||t)::regclass;
  if (select relkind from pg_class where oid=oid_)<>'r' then raise exception 'social_import_migration_incompatible: public.% exists but is not an ordinary table',t; end if;
  select coalesce(array_agg(a.attname||' '||format_type(a.atttypid,a.atttypmod)||case when a.attnotnull then ' not null' else '' end),'{}') into act
   from pg_attribute a where a.attrelid=oid_ and a.attnum>0 and not a.attisdropped;
  select coalesce(array_agg(e),'{}') into missing from unnest(exp) e where e<>all(act);
  if cardinality(missing)>0 then raise exception 'social_import_migration_incompatible: public.% has an unexpected shape; missing or different columns: %',t,missing; end if;
  if exists(select 1 from pg_policy where polrelid=oid_) then raise exception 'social_import_migration_incompatible: public.% has RLS policies; browser roles must have none',t; end if;
 end loop;
 -- keys: (table, contype, ordered column list)
 for r in select * from (values
  ('social_import_runs','p','id'),('social_import_runs','u','workspace_id,request_id'),
  ('social_import_map','p','workspace_id,pack_id,post_id,variant_id'),('social_import_map','u','draft_id')) v(tbl,ct,cols)
 loop
  if not exists(select 1 from pg_constraint c where c.conrelid=('public.'||r.tbl)::regclass and c.contype=r.ct::"char"
   and (select string_agg(a.attname,',' order by u.ord) from unnest(c.conkey) with ordinality u(attnum,ord) join pg_attribute a on a.attrelid=c.conrelid and a.attnum=u.attnum)=r.cols) then
   raise exception 'social_import_migration_incompatible: public.% lacks the expected % constraint on (%)',r.tbl,case r.ct when 'p' then 'primary key' else 'unique' end,r.cols; end if;
 end loop;
 -- foreign keys: (table, column, referenced table)
 for r in select * from (values
  ('social_import_runs','workspace_id','social_workspaces'),('social_import_runs','actor_id','user_profiles'),
  ('social_import_map','workspace_id','social_workspaces'),('social_import_map','draft_id','social_posts'),('social_import_map','imported_by','user_profiles'),('social_import_map','last_run_id','social_import_runs')) v(tbl,col,ref)
 loop
  if not exists(select 1 from pg_constraint c where c.conrelid=('public.'||r.tbl)::regclass and c.contype='f' and c.confrelid=('public.'||r.ref)::regclass
   and c.conkey=array[(select attnum from pg_attribute where attrelid=c.conrelid and attname=r.col)]) then
   raise exception 'social_import_migration_incompatible: public.%.% lacks the expected foreign key to public.%',r.tbl,r.col,r.ref; end if;
 end loop;
 -- check constraints: (table, column, token that must appear in the normalised definition)
 for r in select * from (values
  ('social_import_runs','pack_id','A-Za-z0-9'),('social_import_runs','pack_version','1000000'),
  ('social_import_map','pack_id','A-Za-z0-9'),('social_import_map','post_id','A-Za-z0-9'),('social_import_map','variant_id','A-Za-z0-9'),('social_import_map','pack_version','1000000'),
  ('social_import_map','content_fingerprint','0-9a-f'),('social_import_map','platform','facebook'),('social_import_map','asset','4000')) v(tbl,col,tok)
 loop
  if not exists(select 1 from pg_constraint c where c.conrelid=('public.'||r.tbl)::regclass and c.contype='c'
   and c.conkey=array[(select attnum from pg_attribute where attrelid=c.conrelid and attname=r.col)] and pg_get_constraintdef(c.oid) like '%'||r.tok||'%') then
   raise exception 'social_import_migration_incompatible: public.%.% lacks the expected check constraint (%)',r.tbl,r.col,r.tok; end if;
 end loop;
end $$;

-- Function ownership verification: CREATE OR REPLACE may only replace a function that is already this
-- migration's own (plpgsql, security invoker, source references the import tables). Anything else aborts.
do $$ declare r record; f record;
begin
 for r in select * from (values
  ('public.social_import_pack(uuid,uuid,jsonb)','jsonb','social_import_runs'),
  ('public.social_import_status(uuid,uuid,text,uuid)','jsonb','social_import_runs'),
  ('public.social_import_require_media()','trigger','social_media_required')) v(sig,ret,marker)
 loop
  if to_regprocedure(r.sig) is null then continue; end if;
  select p.prosecdef,l.lanname,p.prorettype::regtype::text rt,p.prosrc,p.proconfig into f from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=to_regprocedure(r.sig);
  if f.lanname<>'plpgsql' or f.prosecdef or f.rt<>r.ret or position(r.marker in f.prosrc)=0 or f.proconfig is distinct from array['search_path=""'] then
   raise exception 'social_import_migration_incompatible: function % already exists but is not the content-pack importer function; refusing to replace it',r.sig; end if;
 end loop;
end $$;

create or replace function public.social_import_pack(p_workspace uuid,p_actor uuid,p_input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 v_pack text:=p_input->>'packId'; v_pack_version integer; v_request uuid; it record; v_item jsonb; m public.social_import_map; p public.social_posts; run public.social_import_runs;
 v_post text; v_variant text; v_platform text; v_account uuid; v_caption text; v_first text; v_fp text; v_asset jsonb; v_proposed timestamptz; v_base integer; v_confirm boolean;
 v_snapshot jsonb; v_digest text; v_id uuid; n integer; v_results jsonb:='[]'::jsonb; v_row jsonb; v_status text; v_code text; v_reason text; v_counts jsonb;
 v_uuid text:='^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'; v_ident text:='^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$';
begin
 perform public.social_require_actor(p_workspace,p_actor);
 if jsonb_typeof(p_input)<>'object' or v_pack is null or v_pack !~ v_ident or p_input->>'requestId' is null or p_input->>'requestId' !~ v_uuid or p_input->>'packVersion' !~ '^[1-9][0-9]{0,5}$' or jsonb_typeof(p_input->'items')<>'array' or jsonb_array_length(p_input->'items') not between 1 and 50 then raise exception 'social_import_invalid'; end if;
 v_request:=(p_input->>'requestId')::uuid; v_pack_version:=(p_input->>'packVersion')::integer;
 -- One import per workspace+pack at a time: concurrent identical imports queue and then see the mapping.
 perform pg_advisory_xact_lock(hashtextextended(p_workspace::text||':import:'||v_pack,0));
 select * into run from public.social_import_runs where workspace_id=p_workspace and request_id=v_request;
 if run.id is not null then
  if run.pack_id<>v_pack then raise exception 'social_identity_conflict'; end if;
  return jsonb_build_object('packId',run.pack_id,'packVersion',run.pack_version,'runId',run.id,'replayed',true,'counts',run.counts,'results',run.results);
 end if;
 for it in select value,ordinality from jsonb_array_elements(p_input->'items') with ordinality loop
  v_item:=it.value; v_post:=v_item->>'postId'; v_variant:=v_item->>'variantId'; v_status:=null; v_code:=null; v_reason:=null; m:=null; p:=null; v_id:=null;
  if jsonb_typeof(v_item)<>'object' or v_post is null or v_variant is null or v_post !~ v_ident or v_variant !~ v_ident then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','blocked','code','invalid_item','reason','Item identifiers are invalid.')); continue;
  end if;
  v_platform:=v_item->>'platform'; v_caption:=v_item->>'caption'; v_first:=coalesce(v_item->>'firstComment',''); v_fp:=v_item->>'fingerprint'; v_asset:=v_item->'asset';
  v_confirm:=coalesce(v_item->>'confirmUpdate','false')='true'; v_base:=case when v_item->>'baseVersion' ~ '^[0-9]{1,7}$' then (v_item->>'baseVersion')::integer end;
  if v_platform is null or v_platform not in ('instagram','facebook') or v_caption is null or length(v_caption) not between 1 and 10000 or (v_platform='instagram' and length(v_caption)>2200) or length(v_first)>2200
   or v_fp is null or v_fp !~ '^[0-9a-f]{64}$' or jsonb_typeof(v_asset) is distinct from 'object' or octet_length(v_asset::text)>4000
   or v_item->>'proposedAt' is not null and v_item->>'proposedAt' !~ '^\d{4}-\d{2}-\d{2}T' then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','blocked','code','invalid_item','reason','Item content failed validation.')); continue;
  end if;
  begin
   v_proposed:=(v_item->>'proposedAt')::timestamptz;
  exception when others then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','blocked','code','invalid_item','reason','Proposed time is not a valid timestamp.')); continue;
  end;
  if v_item->>'accountId' is null or v_item->>'accountId' !~ v_uuid then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','blocked','code','account_unmapped','reason','Map this destination to an accessible '||v_platform||' account.')); continue;
  end if;
  v_account:=(v_item->>'accountId')::uuid;
  if not exists(select 1 from public.social_workspaces w,jsonb_array_elements(w.accounts) wa where w.id=p_workspace and wa->>'id'=v_account::text and wa->>'platform'=v_platform) then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','blocked','code','account_denied','reason','The selected account is outside this workspace or platform.')); continue;
  end if;
  -- Same snapshot shape and digest as social_command save, with no media: visibly incomplete.
  v_snapshot:=jsonb_build_object('caption',v_caption,'firstComment',v_first,'accounts',jsonb_build_array(jsonb_build_object('id',v_account,'platform',v_platform)),'media','[]'::jsonb,'scheduledAt',null,'settings',jsonb_build_object('format','image-first','timezone','America/Jamaica'));
  v_digest:=encode(sha256(convert_to(v_snapshot::text,'UTF8')),'hex');
  select * into m from public.social_import_map where workspace_id=p_workspace and pack_id=v_pack and post_id=v_post and variant_id=v_variant for update;
  if m.draft_id is null then
   v_id:=gen_random_uuid();
   insert into public.social_posts(id,workspace_id,created_by,snapshot,fingerprint,scheduled_at) values(v_id,p_workspace,p_actor,v_snapshot,v_digest,null) returning * into p;
   insert into public.social_revisions values(p.id,p.version,p.snapshot,p.fingerprint,p_actor,now());
   insert into public.social_import_map(workspace_id,pack_id,post_id,variant_id,draft_id,pack_version,content_fingerprint,platform,account_id,proposed_at,asset,draft_version,draft_fingerprint,imported_by)
    values(p_workspace,v_pack,v_post,v_variant,p.id,v_pack_version,v_fp,v_platform,v_account,v_proposed,v_asset,p.version,p.fingerprint,p_actor) on conflict(workspace_id,pack_id,post_id,variant_id) do nothing;
   get diagnostics n=row_count;
   if n=1 then
    insert into public.social_audit(workspace_id,post_id,actor_id,event,details) values(p_workspace,p.id,p_actor,'content_pack_draft_created',jsonb_build_object('packId',v_pack,'packVersion',v_pack_version,'postId',v_post,'variantId',v_variant,'fingerprint',v_fp));
    v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','created','draftId',p.id,'version',p.version,'state',p.state)); continue;
   end if;
   -- Lost an insert race: discard the speculative draft and fall through to the winner's mapping.
   delete from public.social_revisions where post_id=v_id; delete from public.social_posts where id=v_id;
   select * into m from public.social_import_map where workspace_id=p_workspace and pack_id=v_pack and post_id=v_post and variant_id=v_variant for update;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(m.draft_id::text,0));
  select * into p from public.social_posts where id=m.draft_id and workspace_id=p_workspace for update;
  if p.id is null then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','conflict','code','draft_missing','draftId',m.draft_id,'reason','The mapped draft is unavailable.')); continue;
  end if;
  if m.content_fingerprint=v_fp and m.account_id=v_account then
   if m.pack_version<>v_pack_version then update public.social_import_map set pack_version=v_pack_version,updated_at=now() where workspace_id=m.workspace_id and pack_id=m.pack_id and post_id=m.post_id and variant_id=m.variant_id; end if;
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','unchanged','draftId',p.id,'version',p.version,'state',p.state)); continue;
  end if;
  if p.state<>'draft' then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','conflict','code','draft_locked','draftId',p.id,'version',p.version,'state',p.state,'reason','The draft is '||p.state||'. Imports never change submitted, approved, scheduled, published, cancelled, partial or uncertain history; create a new revision manually.')); continue;
  end if;
  if p.version<>m.draft_version or p.fingerprint<>m.draft_fingerprint or exists(select 1 from public.social_approvals where post_id=p.id) then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','conflict','code','draft_edited','draftId',p.id,'version',p.version,'state',p.state,'reason','The draft was edited or reviewed after import; it is protected. Merge the pack change manually.')); continue;
  end if;
  if not v_confirm then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','conflict','code','update_not_confirmed','draftId',p.id,'version',p.version,'state',p.state,'reason','The pack changed this item. Review the diff and confirm the update.')); continue;
  end if;
  -- Compare-and-swap: the update must be against the revision whose diff the reviewer saw.
  if v_base is distinct from p.version then
   v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','conflict','code','revision_changed','draftId',p.id,'version',p.version,'state',p.state,'reason','The draft revision changed since the preview. Preview again.')); continue;
  end if;
  if v_digest is distinct from p.fingerprint then
   update public.social_posts set snapshot=v_snapshot,fingerprint=v_digest,version=version+1,updated_at=now() where id=p.id and version=v_base returning * into p;
   insert into public.social_revisions values(p.id,p.version,p.snapshot,p.fingerprint,p_actor,now());
  end if;
  update public.social_import_map set pack_version=v_pack_version,content_fingerprint=v_fp,platform=v_platform,account_id=v_account,proposed_at=v_proposed,asset=v_asset,draft_version=p.version,draft_fingerprint=p.fingerprint,imported_by=p_actor,updated_at=now() where workspace_id=m.workspace_id and pack_id=m.pack_id and post_id=m.post_id and variant_id=m.variant_id;
  insert into public.social_audit(workspace_id,post_id,actor_id,event,details) values(p_workspace,p.id,p_actor,'content_pack_draft_updated',jsonb_build_object('packId',v_pack,'packVersion',v_pack_version,'postId',v_post,'variantId',v_variant,'fingerprint',v_fp,'version',p.version));
  v_results:=v_results||jsonb_build_array(jsonb_build_object('postId',v_post,'variantId',v_variant,'status','updated','draftId',p.id,'version',p.version,'state',p.state));
 end loop;
 select jsonb_build_object('created',count(*) filter(where r->>'status'='created'),'unchanged',count(*) filter(where r->>'status'='unchanged'),'updated',count(*) filter(where r->>'status'='updated'),'conflict',count(*) filter(where r->>'status'='conflict'),'blocked',count(*) filter(where r->>'status'='blocked')) into v_counts from jsonb_array_elements(v_results) r;
 insert into public.social_import_runs(workspace_id,request_id,pack_id,pack_version,actor_id,counts,results) values(p_workspace,v_request,v_pack,v_pack_version,p_actor,v_counts,v_results) returning * into run;
 update public.social_import_map set last_run_id=run.id where workspace_id=p_workspace and pack_id=v_pack and draft_id in (select (r->>'draftId')::uuid from jsonb_array_elements(v_results) r where r->>'status' in ('created','updated'));
 insert into public.social_audit(workspace_id,actor_id,event,details) values(p_workspace,p_actor,'content_pack_import',jsonb_build_object('packId',v_pack,'packVersion',v_pack_version,'runId',run.id,'counts',v_counts));
 return jsonb_build_object('packId',v_pack,'packVersion',v_pack_version,'runId',run.id,'replayed',false,'counts',v_counts,'results',v_results);
end $$;

-- Read-only: lets a client that timed out discover exactly what was imported. Optionally by pack or by request id.
create or replace function public.social_import_status(p_workspace uuid,p_actor uuid,p_pack text default null,p_request uuid default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare v_items jsonb; v_runs jsonb; v_run jsonb;
begin
 perform public.social_require_actor(p_workspace,p_actor);
 if p_pack is not null and p_pack !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$' then raise exception 'social_import_invalid'; end if;
 select coalesce(jsonb_agg(x order by x->>'packId',x->>'postId',x->>'variantId'),'[]'::jsonb) into v_items from (
  select jsonb_build_object('packId',m.pack_id,'postId',m.post_id,'variantId',m.variant_id,'platform',m.platform,'accountId',m.account_id,'draftId',m.draft_id,'packVersion',m.pack_version,
   'fingerprint',m.content_fingerprint,'proposedAt',m.proposed_at,'asset',m.asset,'importedVersion',m.draft_version,'version',p.version,'state',p.state,
   'edited',(p.version<>m.draft_version or p.fingerprint<>m.draft_fingerprint),'mediaCount',jsonb_array_length(p.snapshot->'media'),
   'caption',p.snapshot->>'caption','firstComment',p.snapshot->>'firstComment','importedAt',m.created_at,'updatedAt',m.updated_at) x
  from public.social_import_map m join public.social_posts p on p.id=m.draft_id where m.workspace_id=p_workspace and (p_pack is null or m.pack_id=p_pack) order by m.pack_id,m.post_id,m.variant_id limit 200) q;
 select coalesce(jsonb_agg(jsonb_build_object('runId',r.id,'requestId',r.request_id,'packId',r.pack_id,'packVersion',r.pack_version,'counts',r.counts,'createdAt',r.created_at) order by r.created_at desc),'[]'::jsonb) into v_runs
  from (select * from public.social_import_runs where workspace_id=p_workspace and (p_pack is null or pack_id=p_pack) order by created_at desc limit 10) r;
 if p_request is not null then
  select jsonb_build_object('runId',r.id,'requestId',r.request_id,'packId',r.pack_id,'packVersion',r.pack_version,'counts',r.counts,'results',r.results,'createdAt',r.created_at) into v_run from public.social_import_runs r where r.workspace_id=p_workspace and r.request_id=p_request;
 end if;
 return jsonb_build_object('items',v_items,'runs',v_runs,'run',v_run);
end $$;

-- Imported drafts have no media. They must not be approvable until verified media is attached through
-- the normal revision flow. Enforced in the database so no code path can bypass it.
create or replace function public.social_import_require_media() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.decision='approved' and exists(select 1 from public.social_import_map m where m.draft_id=new.post_id)
  and exists(select 1 from public.social_posts p where p.id=new.post_id and jsonb_array_length(p.snapshot->'media')=0) then raise exception 'social_media_required'; end if;
 return new;
end $$;
-- Trigger: create only if absent; if present it must be exactly ours (enabled, BEFORE INSERT ROW, this function).
do $$ declare tg record; begin
 select t.tgenabled,(select pn.nspname||'.'||p.proname from pg_proc p join pg_namespace pn on pn.oid=p.pronamespace where p.oid=t.tgfoid) fn,(t.tgtype & 1)=1 is_row,(t.tgtype & 2)=2 is_before,(t.tgtype & 28)=4 ins_only into tg
  from pg_trigger t where t.tgrelid='public.social_approvals'::regclass and t.tgname='social_import_approval_media' and not t.tgisinternal;
 if not found then
  create trigger social_import_approval_media before insert on public.social_approvals for each row execute function public.social_import_require_media();
 elsif tg.fn<>'public.social_import_require_media' or tg.tgenabled<>'O' or not tg.is_row or not tg.is_before or not tg.ins_only then
  raise exception 'social_import_migration_incompatible: trigger social_import_approval_media already exists on public.social_approvals but is not the expected enabled BEFORE INSERT row trigger'; end if;
end $$;

do $$ declare t text; begin
 foreach t in array array['social_import_runs','social_import_map'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public, anon, authenticated',t);
  execute format('grant select,insert,update,delete on public.%I to service_role',t);
 end loop;
end $$;
revoke all on function public.social_import_pack(uuid,uuid,jsonb),public.social_import_status(uuid,uuid,text,uuid),public.social_import_require_media() from public,anon,authenticated;
grant execute on function public.social_import_pack(uuid,uuid,jsonb),public.social_import_status(uuid,uuid,text,uuid) to service_role;
commit;
