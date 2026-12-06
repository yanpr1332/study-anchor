-- COL-02: voluntary departure, scoped to the signed-in non-owner.
-- Isolated-test migration. No workspace or account is deleted.
begin;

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
-- A real FK makes unassignment safe against concurrent assignment/claim.
-- NOT VALID does not alter historical rows (including any legacy orphan);
-- active references are cleared on removal and new references are enforced.
create index if not exists ate_tasks_workspace_assignee
  on public.ate_workspace_tasks(workspace_id,assigned_to);
alter table public.ate_workspace_tasks
  add constraint ate_task_assignee_membership
  foreign key (workspace_id,assigned_to)
  references public.ate_workspace_members(workspace_id,user_id)
  on delete set null (assigned_to) not valid;

create or replace function public.ate_join_workspace(p_token text, p_display_name text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_invite public.ate_workspace_invites%rowtype;
declare v_count int;
declare v_workspace uuid;
declare v_hash text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$'
     or p_display_name is null or char_length(trim(p_display_name)) not between 1 and 60 then
    raise exception 'Invalid invitation or display name';
  end if;
  v_hash := pg_catalog.encode(extensions.digest(p_token,'sha256'),'hex');
  select workspace_id into v_workspace from public.ate_workspace_invites where token_hash=v_hash;
  if not found then raise exception 'Invitation expired or invalid'; end if;
  -- Issuance, redemption and both kinds of departure take the workspace lock
  -- first. Re-read the token under that lock in case it was just invalidated.
  perform 1 from public.ate_workspaces where id=v_workspace for update;
  select * into v_invite from public.ate_workspace_invites
    where workspace_id=v_workspace and token_hash=v_hash for update;
  if not found or v_invite.expires_at <= pg_catalog.clock_timestamp() or v_invite.remaining_uses < 1 then
    raise exception 'Invitation expired or invalid';
  end if;
  if exists(select 1 from public.ate_workspace_members
      where workspace_id=v_invite.workspace_id and user_id=auth.uid()) then
    return v_invite.workspace_id;
  end if;
  select count(*) into v_count from public.ate_workspace_members
    where workspace_id=v_invite.workspace_id;
  if v_count >= 5 then raise exception 'Workspace member limit reached'; end if;
  insert into public.ate_workspace_members(workspace_id,user_id,role,display_name)
    values(v_invite.workspace_id,auth.uid(),'member',trim(p_display_name));
  update public.ate_workspace_invites
    set remaining_uses=remaining_uses-1 where id=v_invite.id;
  return v_invite.workspace_id;
end;
$$;

create or replace function public.ate_revoke_workspace_member(
  p_workspace uuid,p_user uuid
) returns boolean language plpgsql volatile security definer set search_path = ''
as $$
begin
  if auth.uid() is null or p_workspace is null or p_user is null then
    raise exception 'Authenticated owner and valid workspace/member required';
  end if;
  perform 1 from public.ate_workspaces where id=p_workspace for update;
  if not found or not exists (
    select 1 from public.ate_workspace_members
    where workspace_id=p_workspace and user_id=auth.uid() and role='owner'
  ) then
    raise exception 'Only the workspace owner may revoke membership';
  end if;
  if p_user=auth.uid() or not exists (
    select 1 from public.ate_workspace_members
    where workspace_id=p_workspace and user_id=p_user and role='member'
  ) then
    raise exception 'Target must be a current non-owner member';
  end if;
  delete from public.ate_workspace_members
    where workspace_id=p_workspace and user_id=p_user and role='member';
  -- Existing shared invite links must not silently re-enable revoked access.
  delete from public.ate_workspace_invites where workspace_id=p_workspace;
  return true;
end;
$$;
create or replace function public.ate_leave_workspace(p_workspace uuid)
returns boolean language plpgsql volatile security definer set search_path = ''
as $$
declare v_actor uuid := auth.uid(); v_role text;
begin
  if v_actor is null or p_workspace is null then raise insufficient_privilege; end if;
  -- Same result for an already-left member and an unknown workspace.
  if not public.ate_is_member(p_workspace) then return false; end if;
  perform 1 from public.ate_workspaces where id=p_workspace for update;
  select role into v_role from public.ate_workspace_members
    where workspace_id=p_workspace and user_id=v_actor;
  if not found then return false; end if;
  if v_role is distinct from 'member' then raise insufficient_privilege; end if;

  -- Existing cascades/triggers drop personal shares, collections, availability
  -- and task participation. Team rows and review events are not deleted.
  delete from public.ate_workspace_members
    where workspace_id=p_workspace and user_id=v_actor and role='member';
  delete from public.ate_workspace_invites where workspace_id=p_workspace;
  return true;
end;
$$;

revoke all on function public.ate_leave_workspace(uuid) from public,anon,authenticated;
grant execute on function public.ate_leave_workspace(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
