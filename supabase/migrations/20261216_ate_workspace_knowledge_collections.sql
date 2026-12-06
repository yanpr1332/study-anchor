-- Explicit multi-source collections are separate from single shares and their legacy read protocol.
begin;
create table if not exists public.ate_workspace_knowledge_collections (
  id uuid primary key,
  workspace_id uuid not null references public.ate_workspaces(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  audience text not null check(audience in ('all','owner','member')),
  title text,
  entries jsonb,
  withdrawn boolean not null default false,
  created_at timestamptz not null default statement_timestamp(),
  check ((withdrawn and title is null and entries is null) or
    (not withdrawn and title is not null and char_length(title) between 1 and 100
      and entries is not null and jsonb_typeof(entries)='array'))
);
create index if not exists ate_active_collections_by_workspace on
  public.ate_workspace_knowledge_collections(workspace_id,created_at desc,id) where not withdrawn;
alter table public.ate_workspace_knowledge_collections enable row level security;
revoke all on public.ate_workspace_knowledge_collections from public,anon,authenticated;

create or replace function public.ate_clear_revoked_knowledge_collections()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  update public.ate_workspace_knowledge_collections set withdrawn=true,title=null,entries=null
    where workspace_id=old.workspace_id and author_id=old.user_id and not withdrawn;
  return old;
end;
$$;
drop trigger if exists ate_members_clear_collections on public.ate_workspace_members;
create trigger ate_members_clear_collections after delete on public.ate_workspace_members
  for each row execute function public.ate_clear_revoked_knowledge_collections();

create or replace function public.ate_knowledge_collection(
  p_workspace uuid,p_action text,p_id uuid,p_audience text,p_title text,p_entries jsonb
) returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_role text;
  v_entry jsonb;
  v_record public.ate_workspace_knowledge_collections%rowtype;
  v_collections jsonb;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('list','share','withdraw')
     or (p_id is null) is distinct from (p_action='list') then
    raise exception 'Invalid collection action' using errcode='22023';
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
    if p_audience is null or p_audience not in ('all','owner','member') or p_title is null
       or char_length(p_title) not between 1 and 100 or p_title !~ '[^[:space:]]'
       or p_entries is null or jsonb_typeof(p_entries)<>'array' then
      raise exception 'Invalid collection preview' using errcode='22023';
    end if;
    if jsonb_array_length(p_entries) not between 2 and 6 then
      raise exception 'A collection requires 2 to 6 entries' using errcode='22023';
    end if;
    for v_entry in select value from jsonb_array_elements(p_entries) loop
      if jsonb_typeof(v_entry)<>'object' then
        raise exception 'Invalid collection entry' using errcode='22023';
      end if;
      if (v_entry - 'sourceKind' - 'title' - 'excerpt')<>'{}'::jsonb
        or v_entry->>'sourceKind' is null or v_entry->>'sourceKind' not in ('document','node')
        or jsonb_typeof(v_entry->'title') is distinct from 'string'
        or jsonb_typeof(v_entry->'excerpt') is distinct from 'string'
        or char_length(v_entry->>'title') not between 1 and 180 or v_entry->>'title' !~ '[^[:space:]]'
        or char_length(v_entry->>'excerpt') not between 1 and 2500 or v_entry->>'excerpt' !~ '[^[:space:]]' then
        raise exception 'Invalid collection entry text' using errcode='22023';
      end if;
    end loop;
    select * into v_record from public.ate_workspace_knowledge_collections where id=p_id;
    if found then
      if v_record.withdrawn or v_record.workspace_id<>p_workspace or v_record.author_id<>v_actor
        or v_record.audience<>p_audience or v_record.title<>p_title or v_record.entries<>p_entries then
        raise insufficient_privilege;
      end if;
    else
      if (select count(*) from public.ate_workspace_knowledge_collections where workspace_id=p_workspace and not withdrawn)>=12 then
        raise exception 'Workspace collection capacity reached' using errcode='PT409';
      end if;
      insert into public.ate_workspace_knowledge_collections(id,workspace_id,author_id,audience,title,entries)
        values(p_id,p_workspace,v_actor,p_audience,p_title,p_entries);
    end if;
  else
    if p_audience is not null or p_title is not null or p_entries is not null then
      raise exception 'Unexpected collection fields' using errcode='22023';
    end if;
    if p_action='withdraw' then
      update public.ate_workspace_knowledge_collections set withdrawn=true,title=null,entries=null
        where workspace_id=p_workspace and id=p_id and author_id=v_actor;
      if not found then raise insufficient_privilege; end if;
    end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'authorId',c.author_id,'title',c.title,
    'audience',c.audience,'entries',c.entries,'createdAt',c.created_at) order by c.created_at desc,c.id),'[]'::jsonb)
    into v_collections from public.ate_workspace_knowledge_collections c
    where c.workspace_id=p_workspace and not c.withdrawn and public.ate_assignee_is_member(p_workspace,c.author_id)
      and (c.author_id=v_actor or c.audience='all' or c.audience=v_role);
  return jsonb_build_object('workspaceId',p_workspace,'accountId',v_actor,'changedId',p_id,'items',v_collections);
end;
$$;
revoke all on function public.ate_clear_revoked_knowledge_collections(),
  public.ate_knowledge_collection(uuid,text,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ate_knowledge_collection(uuid,text,uuid,text,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
