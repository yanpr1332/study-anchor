-- COL-06/07: an owner can explicitly reassign unfinished work.
begin;

-- The old desktop's atomic self-claim still works. Direct API updates cannot
-- sidestep the new owner-only version checks for any other assignment change.
-- SECURITY INVOKER distinguishes a direct authenticated write from the
-- checked definer RPC or internally authorized membership FK cleanup.
create or replace function public.ate_guard_direct_task_assignment()
returns trigger language plpgsql security invoker set search_path=''
as $$
begin
  if current_user in ('authenticated','anon')
    and new.assigned_to is distinct from old.assigned_to and (
      old.assigned_to is not null or new.assigned_to is distinct from auth.uid()
      or auth.uid() is null or old.completed or new.completed
      or new.title is distinct from old.title or new.due_date is distinct from old.due_date
    ) then raise insufficient_privilege; end if;
  return new;
end;
$$;
drop trigger if exists ate_guard_direct_task_assignment on public.ate_workspace_tasks;
create trigger ate_guard_direct_task_assignment before update of assigned_to on public.ate_workspace_tasks
  for each row execute function public.ate_guard_direct_task_assignment();

create or replace function public.ate_guard_review_task()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_review public.ate_workspace_task_reviews%rowtype;
begin
  select * into v_review from public.ate_workspace_task_reviews where task_id=old.id;
  if not found then return new; end if;
  if new.completed is distinct from (v_review.state='approved') then
    raise insufficient_privilege;
  end if;
  if new.assigned_to is distinct from old.assigned_to and (
    (new.assigned_to is null and auth.uid()=v_review.reviewer_id)
    or (v_review.state in ('ready','returned') and auth.uid()=v_review.reviewer_id
      and new.assigned_to<>v_review.reviewer_id and exists(
        select 1 from public.ate_workspace_members where workspace_id=old.workspace_id
          and user_id=auth.uid() and role='owner'))
    -- The departed primary assignee can only lose the reference, after
    -- membership is gone. Live members cannot use this to edit a review.
    or (new.assigned_to is null and auth.uid()=old.assigned_to and not exists (
      select 1 from public.ate_workspace_members
      where workspace_id=old.workspace_id and user_id=old.assigned_to))
    or (old.assigned_to is null and new.assigned_to=auth.uid()
      and new.assigned_to<>v_review.reviewer_id and v_review.state in ('ready','returned'))
  ) is not true then raise insufficient_privilege; end if;
  if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then
    perform 1 from public.ate_workspace_members
      where workspace_id=old.workspace_id and user_id=new.assigned_to for share;
    if not found then raise insufficient_privilege; end if;
  end if;
  if new.title is distinct from old.title or new.due_date is distinct from old.due_date then
    raise insufficient_privilege;
  end if;
  return new;
end;
$$;
create or replace function public.ate_reassign_workspace_task(
  p_workspace uuid,p_task uuid,p_expected_assignee uuid,p_expected_updated timestamptz,
  p_expected_revision integer,p_assignee uuid
) returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_task public.ate_workspace_tasks%rowtype;
  v_review public.ate_workspace_task_reviews%rowtype;
  v_outcome text;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_expected_updated is null or not isfinite(p_expected_updated) or p_expected_revision<0 then
    raise exception 'Missing or invalid task snapshot' using errcode='22023';
  end if;
  -- Same lock order as review transitions, role changes, and participant edits.
  perform 1 from public.ate_workspaces where id=p_workspace for update;
  if not found or not exists(select 1 from public.ate_workspace_members
    where workspace_id=p_workspace and user_id=v_actor and role='owner')
  then raise insufficient_privilege; end if;
  select * into v_task from public.ate_workspace_tasks
    where id=p_task and workspace_id=p_workspace for update;
  if not found then raise insufficient_privilege; end if;
  select * into v_review from public.ate_workspace_task_reviews
    where task_id=p_task and workspace_id=p_workspace for update;
  if v_task.assigned_to is distinct from p_expected_assignee
    or v_task.updated_at is distinct from p_expected_updated
    or v_review.revision is distinct from p_expected_revision then
    v_outcome:='stale';
  elsif v_task.completed or v_review.state in ('submitted','approved') then
    v_outcome:='locked';
  else
    if p_assignee is not null and (
      p_assignee=v_review.reviewer_id or not public.ate_assignee_is_member(p_workspace,p_assignee)
    ) then raise insufficient_privilege; end if;
    if v_task.assigned_to is distinct from p_assignee then
      -- Existing task journal and role-promotion trigger record this update
      -- and remove any duplicate participant slot for the newly assigned lead.
      update public.ate_workspace_tasks set assigned_to=p_assignee
        where id=p_task and workspace_id=p_workspace returning * into v_task;
    end if;
    v_outcome:='updated';
  end if;
  return jsonb_build_object('workspaceId',p_workspace,'taskId',p_task,'assignedTo',v_task.assigned_to,'outcome',v_outcome);
end;
$$;
revoke all on function public.ate_guard_direct_task_assignment(),
 public.ate_reassign_workspace_task(uuid,uuid,uuid,timestamptz,integer,uuid) from public,anon,authenticated;
grant execute on function public.ate_reassign_workspace_task(uuid,uuid,uuid,timestamptz,integer,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
