-- Disposable fixtures for owner reassignment and legacy claim compatibility.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000601'),('10000000-0000-4000-8000-000000000602'),
 ('10000000-0000-4000-8000-000000000603'),('10000000-0000-4000-8000-000000000604');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000601','Reassign here','10000000-0000-4000-8000-000000000601'),
 ('20000000-0000-4000-8000-000000000602','Other workspace','10000000-0000-4000-8000-000000000604');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000601','10000000-0000-4000-8000-000000000601','owner','Owner'),
 ('20000000-0000-4000-8000-000000000601','10000000-0000-4000-8000-000000000602','member','First'),
 ('20000000-0000-4000-8000-000000000601','10000000-0000-4000-8000-000000000603','member','Second'),
 ('20000000-0000-4000-8000-000000000602','10000000-0000-4000-8000-000000000604','owner','External');
set local role authenticated;
do $$
declare
  own constant uuid:='10000000-0000-4000-8000-000000000601';
  first_member constant uuid:='10000000-0000-4000-8000-000000000602';
  second_member constant uuid:='10000000-0000-4000-8000-000000000603';
  external constant uuid:='10000000-0000-4000-8000-000000000604';
  ws constant uuid:='20000000-0000-4000-8000-000000000601';
  other constant uuid:='20000000-0000-4000-8000-000000000602';
  reviewed uuid; ordinary uuid; t timestamptz; before_submit timestamptz; result jsonb;
begin
  perform set_config('request.jwt.claim.sub',own::text,true);
  reviewed:=public.ate_create_review_task(ws,'Review',null,first_member);
  perform public.ate_replace_task_participants(ws,reviewed,'{}'::uuid[],array[second_member]);
  select updated_at into t from public.ate_workspace_tasks where id=reviewed;
  begin
    perform public.ate_reassign_workspace_task(ws,reviewed,first_member,t,0,own);
    raise exception 'Reviewer assigned themselves';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_reassign_workspace_task(ws,reviewed,first_member,t,0,external);
    raise exception 'Foreign member assigned';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_reassign_workspace_task(other,reviewed,first_member,t,0,second_member);
    raise exception 'Cross-workspace assignment';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',second_member::text,true);
  begin
    perform public.ate_reassign_workspace_task(ws,reviewed,first_member,t,0,second_member);
    raise exception 'Non-owner reassigned the task';
  exception when insufficient_privilege then null; end;
  begin
    update public.ate_workspace_tasks set assigned_to=second_member where id=reviewed;
    raise exception 'Legacy direct update bypassed reassignment';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',own::text,true);
  begin
    update public.ate_workspace_tasks set assigned_to=second_member where id=reviewed;
    raise exception 'Owner direct update bypassed snapshot checks';
  exception when insufficient_privilege then null; end;
  result:=public.ate_reassign_workspace_task(ws,reviewed,first_member,t,0,second_member);
  if result->>'outcome' is distinct from 'updated' or result->>'assignedTo' is distinct from second_member::text
    or exists(select 1 from public.ate_workspace_task_participants where task_id=reviewed and user_id=second_member)
    then raise exception 'Assignment or participant promotion failed'; end if;
  if public.ate_reassign_workspace_task(ws,reviewed,first_member,t,0,null)->>'outcome' is distinct from 'stale'
    then raise exception 'Old assignee snapshot was accepted'; end if;
  select updated_at into before_submit from public.ate_workspace_tasks where id=reviewed;
  perform set_config('request.jwt.claim.sub',second_member::text,true);
  perform public.ate_transition_task_review(ws,reviewed,'submit',0,'Ready for review');
  perform set_config('request.jwt.claim.sub',own::text,true);
  if public.ate_reassign_workspace_task(ws,reviewed,second_member,before_submit,0,first_member)->>'outcome' is distinct from 'stale'
    then raise exception 'Old review revision was accepted'; end if;
  select updated_at into t from public.ate_workspace_tasks where id=reviewed;
  if public.ate_reassign_workspace_task(ws,reviewed,second_member,t,1,first_member)->>'outcome' is distinct from 'locked'
    then raise exception 'Submitted task was assignable'; end if;
  perform public.ate_transition_task_review(ws,reviewed,'return',1,'Reassign safely');
  select updated_at into t from public.ate_workspace_tasks where id=reviewed;
  if public.ate_reassign_workspace_task(ws,reviewed,second_member,t,2,first_member)->>'outcome' is distinct from 'updated'
    or not exists(select 1 from public.ate_workspace_task_reviews
       where task_id=reviewed and revision=2 and state='returned')
    or (select count(*) from public.ate_workspace_task_review_events where task_id=reviewed)<>2
    then raise exception 'Returned task reassignment changed review history'; end if;

  insert into public.ate_workspace_tasks(workspace_id,created_by,title) values(ws,own,'Ordinary task')
    returning id into ordinary;
  perform set_config('request.jwt.claim.sub',first_member::text,true);
  -- Old clients can still claim an unassigned task for themselves.
  update public.ate_workspace_tasks set assigned_to=first_member where id=ordinary and assigned_to is null;
  if not exists(select 1 from public.ate_workspace_tasks where id=ordinary and assigned_to=first_member)
    then raise exception 'Legacy self-claim stopped working'; end if;
  perform set_config('request.jwt.claim.sub',own::text,true);
  select updated_at into t from public.ate_workspace_tasks where id=ordinary;
  if public.ate_reassign_workspace_task(ws,ordinary,first_member,t,null,null)->>'outcome' is distinct from 'updated'
    then raise exception 'Ordinary task could not be unassigned'; end if;
  update public.ate_workspace_tasks set completed=true where id=ordinary;
  select updated_at into t from public.ate_workspace_tasks where id=ordinary;
  if public.ate_reassign_workspace_task(ws,ordinary,null,t,null,first_member)->>'outcome' is distinct from 'locked'
    then raise exception 'Completed task was assignable'; end if;
end $$;
reset role;
rollback;
