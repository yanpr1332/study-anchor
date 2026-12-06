-- COL-05: immutable, opt-in, bounded text snapshots, not access to personal storage.
begin;
create table if not exists public.ate_workspace_knowledge_shares (
  id uuid primary key,
  workspace_id uuid not null references public.ate_workspaces(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  source_kind text not null check(source_kind in ('document','node')),
  audience text not null check(audience in ('all','owner','member')),
  title text,
  excerpt text,
  created_at timestamptz not null default statement_timestamp(),
  withdrawn boolean not null default false,
  check ((withdrawn and title is null and excerpt is null) or
    (not withdrawn and title is not null and excerpt is not null
     and char_length(title) between 1 and 180 and char_length(excerpt) between 1 and 8000))
);
create index if not exists ate_knowledge_shares_workspace
  on public.ate_workspace_knowledge_shares(workspace_id,created_at desc,id) where not withdrawn;
alter table public.ate_workspace_knowledge_shares enable row level security;
-- No table access from clients, even for reads; only the scoped RPC below.
revoke all on public.ate_workspace_knowledge_shares from public,anon,authenticated;

create or replace function public.ate_clear_revoked_knowledge_shares()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.ate_workspace_knowledge_shares set withdrawn=true,title=null,excerpt=null
    where workspace_id=old.workspace_id and author_id=old.user_id and not withdrawn;
  return old;
end;
$$;
drop trigger if exists ate_members_clear_knowledge_shares on public.ate_workspace_members;
create trigger ate_members_clear_knowledge_shares after delete on public.ate_workspace_members
  for each row execute function public.ate_clear_revoked_knowledge_shares();

create or replace function public.ate_workspace_knowledge_share(
  p_workspace uuid,p_action text,p_id uuid,p_source_kind text,p_audience text,p_title text,p_excerpt text
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_existing public.ate_workspace_knowledge_shares%rowtype;
  v_items jsonb;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('list','share','withdraw') then
    raise exception 'Invalid knowledge share action' using errcode='22023';
  end if;
  if p_action='list' then
    perform 1 from public.ate_workspaces where id=p_workspace for share;
  else
    perform 1 from public.ate_workspaces where id=p_workspace for update;
  end if;
  if not found then raise insufficient_privilege; end if;
  select role into v_role from public.ate_workspace_members where workspace_id=p_workspace and user_id=v_actor;
  if not found then raise insufficient_privilege; end if;

  if p_action='share' then
    if p_id is null or p_source_kind is null or p_source_kind not in ('document','node')
       or p_audience is null or p_audience not in ('all','owner','member')
       or p_title is null or char_length(p_title) not between 1 and 180 or btrim(p_title)=''
       or p_excerpt is null or char_length(p_excerpt) not between 1 and 8000 or btrim(p_excerpt)='' then
      raise exception 'Invalid knowledge snapshot' using errcode='22023';
    end if;
    select * into v_existing from public.ate_workspace_knowledge_shares where id=p_id;
    if found then
      if v_existing.workspace_id<>p_workspace or v_existing.author_id<>v_actor or v_existing.withdrawn
         or v_existing.source_kind<>p_source_kind or v_existing.audience<>p_audience
         or v_existing.title<>p_title or v_existing.excerpt<>p_excerpt then raise insufficient_privilege; end if;
    else
      if (select count(*) from public.ate_workspace_knowledge_shares where workspace_id=p_workspace
            and not withdrawn)>=40 then
        raise exception 'Workspace knowledge share limit reached' using errcode='22023';
      end if;
      insert into public.ate_workspace_knowledge_shares(id,workspace_id,author_id,source_kind,audience,title,excerpt)
        values(p_id,p_workspace,v_actor,p_source_kind,p_audience,p_title,p_excerpt);
    end if;
  else
    if p_source_kind is not null or p_audience is not null or p_title is not null or p_excerpt is not null
       or (p_action='list' and p_id is not null) or (p_action='withdraw' and p_id is null) then
      raise exception 'Unexpected knowledge share payload' using errcode='22023';
    end if;
    if p_action='withdraw' then
      update public.ate_workspace_knowledge_shares set withdrawn=true,title=null,excerpt=null
        where id=p_id and workspace_id=p_workspace and author_id=v_actor;
      if not found then raise insufficient_privilege; end if;
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'authorId',s.author_id,'sourceKind',s.source_kind,
     'audience',s.audience,'title',s.title,'excerpt',s.excerpt,'createdAt',s.created_at)
     order by s.created_at desc,s.id),'[]'::jsonb) into v_items
    from public.ate_workspace_knowledge_shares s where s.workspace_id=p_workspace and not s.withdrawn
    and (s.author_id=v_actor or s.audience='all' or s.audience=v_role)
    and public.ate_assignee_is_member(p_workspace,s.author_id);
  return jsonb_build_object('workspaceId',p_workspace,'accountId',v_actor,'changedId',p_id,'items',v_items);
end;
$$;
revoke all on function public.ate_clear_revoked_knowledge_shares(),
  public.ate_workspace_knowledge_share(uuid,text,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.ate_workspace_knowledge_share(uuid,text,uuid,text,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
