-- COL-08: explicitly shared group milestones. No personal calendar integration.
begin;
create table if not exists public.ate_workspace_milestones (
  id uuid primary key,
  workspace_id uuid not null references public.ate_workspaces(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  title text not null check (char_length(title) between 1 and 120 and title ~ '[^[:space:]]'),
  due_date date not null,
  completed boolean not null default false,
  revision int not null default 0 check (revision>=0)
);
create index if not exists ate_workspace_milestones_week
  on public.ate_workspace_milestones(workspace_id,due_date,id);
alter table public.ate_workspace_milestones enable row level security;
drop policy if exists ate_workspace_milestones_read on public.ate_workspace_milestones;
create policy ate_workspace_milestones_read on public.ate_workspace_milestones for select to authenticated
  using (public.ate_is_member(workspace_id));
revoke all on public.ate_workspace_milestones from public,anon,authenticated;
grant select on public.ate_workspace_milestones to authenticated;

create or replace function public.ate_workspace_milestone_week(
  p_workspace uuid,p_week date,p_action text,p_id uuid,p_title text,p_due date,p_completed boolean,p_revision int
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_title text := btrim(p_title);
  v_owner boolean;
  v_item public.ate_workspace_milestones%rowtype;
  v_items jsonb;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_week is null or not isfinite(p_week) or p_week not between date '1900-01-01' and date '9999-12-20'
     or extract(isodow from p_week)<>1 or p_action is null or p_action not in ('list','add','set') then
    raise exception 'Invalid milestone week or action' using errcode='22023';
  end if;
  -- Serialized with revocation and competing edits; read-only requests
  -- are deliberately not treated as write authority by the client.
  if p_action='list' then
    perform 1 from public.ate_workspaces where id=p_workspace for share;
  else
    perform 1 from public.ate_workspaces where id=p_workspace for update;
  end if;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;
  select exists(select 1 from public.ate_workspace_members where workspace_id=p_workspace
    and user_id=v_actor and role='owner') into v_owner;
  if p_action<>'list' and not v_owner then raise insufficient_privilege; end if;

  if p_action='add' then
    if p_id is null or v_title is null or char_length(v_title) not between 1 and 120 or v_title !~ '[^[:space:]]'
       or p_due is null or p_due not between p_week and p_week+6 or p_completed is not null or p_revision is not null then
      raise exception 'Invalid group milestone' using errcode='22023';
    end if;
    select * into v_item from public.ate_workspace_milestones where id=p_id;
    if found then
      if v_item.workspace_id<>p_workspace or v_item.created_by<>v_actor or v_item.title<>v_title or v_item.due_date<>p_due
        then raise insufficient_privilege; end if;
    else
      if (select count(*) from public.ate_workspace_milestones
        where workspace_id=p_workspace and due_date between p_week and p_week+6)>=50 then
        raise exception 'Group milestone week is full' using errcode='22023';
      end if;
      insert into public.ate_workspace_milestones(id,workspace_id,created_by,title,due_date)
        values(p_id,p_workspace,v_actor,v_title,p_due);
    end if;
  elsif p_action='set' then
    if p_id is null or p_title is not null or p_due is not null or p_completed is null or p_revision is null or p_revision<0 then
      raise exception 'Invalid milestone update' using errcode='22023';
    end if;
    update public.ate_workspace_milestones set completed=p_completed,revision=revision+1
      where id=p_id and workspace_id=p_workspace and due_date between p_week and p_week+6 and revision=p_revision;
    if not found then raise exception 'Milestone changed; refresh first' using errcode='40001'; end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'title',m.title,'dueDate',m.due_date,
    'completed',m.completed,'revision',m.revision) order by m.due_date,m.id),'[]'::jsonb)
    into v_items from public.ate_workspace_milestones m where m.workspace_id=p_workspace
      and m.due_date between p_week and p_week+6;
  return jsonb_build_object('workspaceId',p_workspace,'weekStart',p_week,'editable',v_owner,'items',v_items);
end;
$$;
revoke all on function public.ate_workspace_milestone_week(uuid,date,text,uuid,text,date,boolean,int)
  from public,anon,authenticated;
grant execute on function public.ate_workspace_milestone_week(uuid,date,text,uuid,text,date,boolean,int)
  to authenticated;
notify pgrst,'reload schema';
commit;
