-- COL-06: collaborative subtasks with explicit completion, not auto-approval.
begin;
create table if not exists public.ate_workspace_task_checklist (
  id uuid primary key,
  task_id uuid not null,
  workspace_id uuid not null,
  created_by uuid not null references auth.users(id),
  title text not null check (char_length(title) between 1 and 120 and title ~ '[^[:space:]]'),
  done boolean not null default false,
  revision int not null default 0 check (revision>=0),
  created_at timestamptz not null default now(),
  foreign key (task_id,workspace_id) references public.ate_workspace_tasks(id,workspace_id) on delete cascade
);
create index if not exists ate_task_checklist_by_task
  on public.ate_workspace_task_checklist(workspace_id,task_id,created_at,id);
alter table public.ate_workspace_task_checklist enable row level security;
drop policy if exists ate_task_checklist_read on public.ate_workspace_task_checklist;
create policy ate_task_checklist_read on public.ate_workspace_task_checklist for select to authenticated
  using (public.ate_is_member(workspace_id));
revoke all on public.ate_workspace_task_checklist from public,anon,authenticated;
grant select on public.ate_workspace_task_checklist to authenticated;

create or replace function public.ate_task_checklist(
  p_workspace uuid,p_task uuid,p_action text,p_item uuid,p_title text,p_done boolean,p_revision int
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_parent public.ate_workspace_tasks%rowtype;
  v_item public.ate_workspace_task_checklist%rowtype;
  v_editable boolean;
  v_title text := btrim(p_title);
  v_items jsonb;
begin
  if v_actor is null or p_action is null or p_action not in ('list','add','set','remove') then
    raise insufficient_privilege;
  end if;
  -- The same lock order as acceptance and membership changes. Mutations
  -- serialize on the parent so its review phase and checklist bound are stable.
  perform 1 from public.ate_workspaces where id=p_workspace for share;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;
  if p_action='list' then
    select * into v_parent from public.ate_workspace_tasks where workspace_id=p_workspace and id=p_task;
  else
    select * into v_parent from public.ate_workspace_tasks where workspace_id=p_workspace and id=p_task for update;
  end if;
  if not found then raise insufficient_privilege; end if;
  v_editable := not v_parent.completed and
    (v_actor=v_parent.created_by or v_actor is not distinct from v_parent.assigned_to or exists(
      select 1 from public.ate_workspace_members where workspace_id=p_workspace and user_id=v_actor and role='owner'))
    and not exists(select 1 from public.ate_workspace_task_reviews where task_id=p_task
      and workspace_id=p_workspace and state in ('submitted','approved'));
  if p_action<>'list' and not v_editable then raise insufficient_privilege; end if;
  if p_action='add' then
    if p_item is null or v_title is null or char_length(v_title) not between 1 and 120 or v_title !~ '[^[:space:]]'
       or p_done is not null or p_revision is not null then
      raise exception 'Invalid checklist item' using errcode='22023';
    end if;
    select * into v_item from public.ate_workspace_task_checklist where id=p_item;
    if found then
      if v_item.task_id<>p_task or v_item.workspace_id<>p_workspace or v_item.created_by<>v_actor
         or v_item.title<>v_title then raise insufficient_privilege; end if;
    else
      if (select count(*) from public.ate_workspace_task_checklist
          where task_id=p_task and workspace_id=p_workspace)>=30 then
        raise exception 'Shared checklist limit reached' using errcode='22023';
      end if;
      insert into public.ate_workspace_task_checklist(id,task_id,workspace_id,created_by,title)
      values(p_item,p_task,p_workspace,v_actor,v_title);
    end if;
  elsif p_action='set' then
    if p_item is null or p_done is null or p_revision is null or p_revision<0 or p_title is not null then
      raise exception 'Invalid checklist update' using errcode='22023';
    end if;
    update public.ate_workspace_task_checklist set done=p_done,revision=revision+1
      where id=p_item and task_id=p_task and workspace_id=p_workspace and revision=p_revision;
    if not found then raise exception 'Checklist changed; refresh first' using errcode='40001'; end if;
  elsif p_action='remove' then
    if p_item is null or p_revision is null or p_revision<0 or p_done is not null or p_title is not null then
      raise exception 'Invalid checklist removal' using errcode='22023';
    end if;
    delete from public.ate_workspace_task_checklist
      where id=p_item and task_id=p_task and workspace_id=p_workspace and revision=p_revision;
    if not found then raise exception 'Checklist changed; refresh first' using errcode='40001'; end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'done',c.done,'revision',c.revision)
    order by c.created_at,c.id),'[]'::jsonb)
  into v_items from public.ate_workspace_task_checklist c
  where c.task_id=p_task and c.workspace_id=p_workspace;
  return jsonb_build_object('workspaceId',p_workspace,'taskId',p_task,'editable',v_editable,'items',v_items);
end;
$$;
revoke all on function public.ate_task_checklist(uuid,uuid,text,uuid,text,boolean,int)
  from public,anon,authenticated;
grant execute on function public.ate_task_checklist(uuid,uuid,text,uuid,text,boolean,int)
  to authenticated;
notify pgrst,'reload schema';
commit;
