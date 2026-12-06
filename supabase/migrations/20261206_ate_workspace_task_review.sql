-- Optional single-owner acceptance. Deploy manually only after review in an
-- isolated test project, after the workspace and member-revocation migrations.
begin;

-- Keep the existing shared-task row/journal schema stable for older desktops.
create table if not exists public.ate_workspace_task_reviews (
  task_id uuid primary key references public.ate_workspace_tasks(id) on delete cascade,
  workspace_id uuid not null references public.ate_workspaces(id) on delete cascade,
  reviewer_id uuid not null references auth.users(id),
  state text not null default 'ready' check (state in ('ready','submitted','returned','approved')),
  revision int not null default 0 check (revision >= 0)
);
create table if not exists public.ate_workspace_task_review_events (
  task_id uuid not null references public.ate_workspace_task_reviews(task_id) on delete cascade,
  workspace_id uuid not null references public.ate_workspaces(id) on delete cascade,
  revision int not null check (revision > 0),
  action text not null check (action in ('submit','approve','return')),
  actor_id uuid not null references auth.users(id),
  note text not null check (char_length(note) between 1 and 1000),
  created_at timestamptz not null default now(),
  primary key (task_id,revision)
);
alter table public.ate_workspace_task_reviews enable row level security;
alter table public.ate_workspace_task_review_events enable row level security;
drop policy if exists ate_task_reviews_read on public.ate_workspace_task_reviews;
create policy ate_task_reviews_read on public.ate_workspace_task_reviews for select to authenticated
  using (public.ate_is_member(workspace_id));
drop policy if exists ate_task_review_events_read on public.ate_workspace_task_review_events;
create policy ate_task_review_events_read on public.ate_workspace_task_review_events for select to authenticated
  using (public.ate_is_member(workspace_id));
revoke all on public.ate_workspace_task_reviews,public.ate_workspace_task_review_events from public,anon,authenticated;
grant select on public.ate_workspace_task_reviews,public.ate_workspace_task_review_events to authenticated;

-- Lock workspace, then task, in the same order as member revocation. Only
-- this authenticated RPC can create a review record; old task inserts remain ordinary.
create or replace function public.ate_create_review_task(
  p_workspace uuid,p_title text,p_due date,p_assignee uuid
) returns uuid language plpgsql volatile security definer set search_path = ''
as $$
declare v_task uuid; v_reviewer uuid; v_actor uuid := auth.uid();
begin
  if v_actor is null then raise insufficient_privilege; end if;
  select created_by into v_reviewer from public.ate_workspaces where id=p_workspace for update;
  if not found or not public.ate_is_member(p_workspace)
     or not exists(select 1 from public.ate_workspace_members
        where workspace_id=p_workspace and user_id=v_reviewer and role='owner') then
    raise insufficient_privilege;
  end if;
  if p_assignee is not null and (p_assignee=v_reviewer or not public.ate_assignee_is_member(p_workspace,p_assignee)) then
    raise exception 'Review task requires an assignee other than its reviewer' using errcode='22023';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 120 then
    raise exception 'Invalid review task title' using errcode='22023';
  end if;
  insert into public.ate_workspace_tasks(workspace_id,created_by,title,due_date,assigned_to,completed)
  values(p_workspace,v_actor,btrim(p_title),p_due,p_assignee,false) returning id into v_task;
  insert into public.ate_workspace_task_reviews(task_id,workspace_id,reviewer_id)
  values(v_task,p_workspace,v_reviewer);
  return v_task;
end;
$$;

-- Protect the legacy ordinary-completion endpoint too. The existing client
-- can still self-claim an eligible task; only the owner can unassign (also
-- needed by member revocation). Neither can tamper with acceptance state.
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
drop trigger if exists ate_guard_review_task on public.ate_workspace_tasks;
create trigger ate_guard_review_task before update on public.ate_workspace_tasks
  for each row execute function public.ate_guard_review_task();

create or replace function public.ate_transition_task_review(
  p_workspace uuid,p_task uuid,p_action text,p_revision int,p_note text
) returns int language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_assignee uuid;
  v_reviewer uuid;
  v_state text;
  v_next text;
  v_revision int;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  perform 1 from public.ate_workspaces where id=p_workspace for update;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;
  select t.assigned_to,r.reviewer_id,r.state,r.revision into v_assignee,v_reviewer,v_state,v_revision
    from public.ate_workspace_tasks t join public.ate_workspace_task_reviews r on r.task_id=t.id
    where t.id=p_task and t.workspace_id=p_workspace and r.workspace_id=p_workspace
    for update of t,r;
  if not found then raise insufficient_privilege; end if;
  if p_action='submit' then
    if v_actor is distinct from v_assignee or v_actor=v_reviewer then raise insufficient_privilege; end if;
    if v_state in ('ready','returned') then v_next:='submitted'; end if;
  elsif p_action in ('approve','return') then
    if v_actor is distinct from v_reviewer or v_actor=v_assignee
       or not exists(select 1 from public.ate_workspace_members
         where workspace_id=p_workspace and user_id=v_actor and role='owner') then
      raise insufficient_privilege;
    end if;
    if v_state='submitted' and (p_action='return' or v_assignee is not null) then
      v_next:=case when p_action='approve' then 'approved' else 'returned' end;
    end if;
  end if;
  if v_next is null or p_revision is distinct from v_revision then
    raise exception 'Review changed; refresh before acting' using errcode='40001';
  end if;
  if p_note is null or char_length(btrim(p_note)) not between 1 and 1000 then
    raise exception 'Review note is required' using errcode='22023';
  end if;
  v_revision:=v_revision+1;
  update public.ate_workspace_task_reviews set state=v_next,revision=v_revision where task_id=p_task;
  insert into public.ate_workspace_task_review_events(task_id,workspace_id,revision,action,actor_id,note)
  values(p_task,p_workspace,v_revision,p_action,v_actor,btrim(p_note));
  -- Existing task journal and Realtime hints publish the transition, even
  -- when only review state changed. The transaction is all-or-nothing.
  update public.ate_workspace_tasks set completed=(v_next='approved') where id=p_task and workspace_id=p_workspace;
  return v_revision;
end;
$$;

revoke all on function public.ate_create_review_task(uuid,text,date,uuid),
  public.ate_transition_task_review(uuid,uuid,text,int,text),
  public.ate_guard_review_task() from public,anon,authenticated;
grant execute on function public.ate_create_review_task(uuid,text,date,uuid),
  public.ate_transition_task_review(uuid,uuid,text,int,text) to authenticated;
notify pgrst,'reload schema';
commit;
