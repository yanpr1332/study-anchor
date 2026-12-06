-- COL-06: several participants, one primary owner, no change to acceptance authority.
begin;
create table if not exists public.ate_workspace_task_participants (
  task_id uuid not null,
  workspace_id uuid not null,
  user_id uuid not null,
  primary key(task_id,user_id),
  foreign key (task_id,workspace_id) references public.ate_workspace_tasks(id,workspace_id) on delete cascade,
  foreign key (workspace_id,user_id) references public.ate_workspace_members(workspace_id,user_id) on delete cascade
);
create index if not exists ate_task_participants_by_member
  on public.ate_workspace_task_participants(workspace_id,user_id,task_id);
alter table public.ate_workspace_task_participants enable row level security;
drop policy if exists ate_task_participants_read on public.ate_workspace_task_participants;
create policy ate_task_participants_read on public.ate_workspace_task_participants for select to authenticated
  using (public.ate_is_member(workspace_id));
revoke all on public.ate_workspace_task_participants from public,anon,authenticated;
grant select on public.ate_workspace_task_participants to authenticated;

create or replace function public.ate_replace_task_participants(
  p_workspace uuid,p_task uuid,p_expected uuid[],p_participants uuid[]
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_parent public.ate_workspace_tasks%rowtype;
  v_review public.ate_workspace_task_reviews%rowtype;
  v_current uuid[];
  v_expected uuid[];
  v_wanted uuid[];
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_expected is null or p_participants is null or cardinality(p_expected)>4 or cardinality(p_participants)>4
     or exists(select 1 from unnest(p_expected) as a(id) where id is null)
     or exists(select 1 from unnest(p_participants) as a(id) where id is null) then
    raise exception 'Invalid participants' using errcode='22023';
  end if;
  perform 1 from public.ate_workspaces where id=p_workspace for update;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;
  select * into v_parent from public.ate_workspace_tasks
    where id=p_task and workspace_id=p_workspace for update;
  if not found or not (v_parent.created_by=v_actor or exists(select 1 from public.ate_workspace_members
      where workspace_id=p_workspace and user_id=v_actor and role='owner')) then raise insufficient_privilege; end if;
  select * into v_review from public.ate_workspace_task_reviews where task_id=p_task and workspace_id=p_workspace;
  if v_parent.completed or v_review.state in ('submitted','approved') then raise insufficient_privilege; end if;
  select array(select distinct id from unnest(p_expected) as a(id) order by id) into v_expected;
  select array(select distinct id from unnest(p_participants) as a(id) order by id) into v_wanted;
  if cardinality(v_expected)<>cardinality(p_expected) or cardinality(v_wanted)<>cardinality(p_participants)
    or exists(select 1 from unnest(v_wanted) as a(id) where id=v_parent.assigned_to
      or id=v_review.reviewer_id or not public.ate_assignee_is_member(p_workspace,id)) then
    raise exception 'Participant must be an eligible workspace member' using errcode='22023';
  end if;
  select array(select user_id from public.ate_workspace_task_participants
    where workspace_id=p_workspace and task_id=p_task order by user_id) into v_current;
  if v_current is distinct from v_wanted then
    if v_current is distinct from v_expected then
      raise exception 'Participants changed; refresh before saving' using errcode='40001';
    end if;
    delete from public.ate_workspace_task_participants where workspace_id=p_workspace and task_id=p_task;
    insert into public.ate_workspace_task_participants(task_id,workspace_id,user_id)
      select p_task,p_workspace,id from unnest(v_wanted) as a(id);
  end if;
  return jsonb_build_object('workspaceId',p_workspace,'taskId',p_task,'participantIds',to_jsonb(v_wanted));
end;
$$;

-- If an ordinary legacy claim promotes a participant to primary, keep the
-- roles mutually exclusive even when an older client writes the parent.
create or replace function public.ate_clear_primary_participant()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.assigned_to is not null and new.assigned_to is distinct from old.assigned_to then
    delete from public.ate_workspace_task_participants
      where task_id=new.id and workspace_id=new.workspace_id and user_id=new.assigned_to;
  end if;
  return new;
end;
$$;
drop trigger if exists ate_clear_primary_participant on public.ate_workspace_tasks;
create trigger ate_clear_primary_participant after update of assigned_to on public.ate_workspace_tasks
  for each row execute function public.ate_clear_primary_participant();

-- INVOKER: all underlying reads still use the existing RLS; no caller-supplied
-- assignee and no extra participant, mail, or private-calendar data returned.
create or replace function public.ate_my_workspace_tasks_v2()
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',t.id,'workspace_id',t.workspace_id,'title',t.title,'due_date',t.due_date,
    'assigned_to',t.assigned_to,'completed',t.completed,'role',t.task_role,
    'ate_workspaces',jsonb_build_object('id',t.workspace_id,'name',t.workspace_name))
    order by t.completed,t.due_date nulls last,t.id),'[]'::jsonb)
  from (
    select p.id,p.workspace_id,p.title,p.due_date,p.assigned_to,p.completed,w.name as workspace_name,
      case when p.assigned_to=auth.uid() then 'primary' else 'participant' end as task_role
    from public.ate_workspace_tasks p join public.ate_workspaces w on w.id=p.workspace_id
    where auth.uid() is not null and (p.assigned_to=auth.uid() or exists(
      select 1 from public.ate_workspace_task_participants a where a.task_id=p.id
        and a.workspace_id=p.workspace_id and a.user_id=auth.uid()))
    order by p.completed,p.due_date nulls last,p.id limit 21
  ) t;
$$;
revoke all on function public.ate_replace_task_participants(uuid,uuid,uuid[],uuid[]),
  public.ate_clear_primary_participant(),public.ate_my_workspace_tasks_v2() from public,anon,authenticated;
grant execute on function public.ate_replace_task_participants(uuid,uuid,uuid[],uuid[]),
  public.ate_my_workspace_tasks_v2() to authenticated;
notify pgrst,'reload schema';
commit;
