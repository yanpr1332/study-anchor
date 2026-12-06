-- COL-05: explicit edit access for a previously selected audience; legacy clients keep read-only behavior.
begin;
alter table public.ate_workspace_knowledge_shares
  add column if not exists audience_can_edit boolean not null default false,
  add column if not exists revision integer not null default 0 check(revision>=0);

create or replace function public.ate_workspace_knowledge_edit(
  p_workspace uuid,p_action text,p_id uuid,p_revision integer,p_editable boolean,p_title text,p_excerpt text
) returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_role text;
  v_share public.ate_workspace_knowledge_shares%rowtype;
  v_items jsonb;
  v_status text:='ready';
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('list','set_access','edit')
    or (p_id is null) is distinct from (p_action='list')
    or (p_revision is null) is distinct from (p_action='list')
    or (p_revision is not null and p_revision<0)
    or (p_editable is not null) is distinct from (p_action='set_access')
    or (p_action<>'edit' and (p_title is not null or p_excerpt is not null))
    or (p_action='edit' and (p_title is null or p_excerpt is null or char_length(p_title) not between 1 and 180
      or char_length(p_excerpt) not between 1 and 8000 or p_title !~ '[^[:space:]]' or p_excerpt !~ '[^[:space:]]')) then
    raise exception 'Invalid knowledge edit request' using errcode='22023';
  end if;
  if p_action='list' then
    perform 1 from public.ate_workspaces where id=p_workspace for share;
  else
    perform 1 from public.ate_workspaces where id=p_workspace for update;
  end if;
  if not found then raise insufficient_privilege; end if;
  select role into v_role from public.ate_workspace_members where workspace_id=p_workspace and user_id=v_actor;
  if not found then raise insufficient_privilege; end if;

  if p_action<>'list' then
    select * into v_share from public.ate_workspace_knowledge_shares where id=p_id and workspace_id=p_workspace
      and not withdrawn and public.ate_assignee_is_member(p_workspace,author_id)
      and (author_id=v_actor or audience='all' or audience=v_role);
    if not found then raise insufficient_privilege; end if;
    if (p_action='set_access' and v_share.author_id<>v_actor)
      or (p_action='edit' and not v_share.audience_can_edit) then raise insufficient_privilege; end if;
    if v_share.revision is distinct from p_revision then
      v_status:='conflict';
    elsif p_action='set_access' then
      update public.ate_workspace_knowledge_shares set audience_can_edit=p_editable,revision=revision+1
        where workspace_id=p_workspace and id=p_id;
    else
      update public.ate_workspace_knowledge_shares set title=p_title,excerpt=p_excerpt,revision=revision+1
        where workspace_id=p_workspace and id=p_id;
    end if;
  end if;

  -- Reuse the exact legacy reader for ACL and wire compatibility. Old clients never see the edit controls.
  select coalesce(jsonb_agg(v.item || jsonb_build_object(
      'revision',s.revision,'audienceCanEdit',s.audience_can_edit,'mayEdit',s.audience_can_edit,
      'mayManageAccess',s.author_id=v_actor) order by v.idx),'[]'::jsonb)
    into v_items
    from jsonb_array_elements(public.ate_workspace_knowledge_share(p_workspace,'list',null,null,null,null,null)->'items')
      with ordinality as v(item,idx)
    join public.ate_workspace_knowledge_shares s on s.id=(v.item->>'id')::uuid and s.workspace_id=p_workspace;
  return jsonb_build_object('workspaceId',p_workspace,'accountId',v_actor,'changedId',p_id,'status',v_status,'items',v_items);
end;
$$;
revoke all on function public.ate_workspace_knowledge_edit(uuid,text,uuid,integer,boolean,text,text) from public,anon,authenticated;
grant execute on function public.ate_workspace_knowledge_edit(uuid,text,uuid,integer,boolean,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
