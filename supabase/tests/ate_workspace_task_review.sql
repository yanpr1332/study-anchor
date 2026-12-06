-- Disposable PostgreSQL/Supabase only, after migrations above. Never run in
-- production. All fixtures are synthetic and this transaction rolls back.
begin;
insert into auth.users(id) values
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002'),
  ('10000000-0000-4000-8000-000000000003'),
  ('10000000-0000-4000-8000-000000000004');
insert into public.ate_workspaces(id,name,created_by)
  values('20000000-0000-4000-8000-000000000001','Synthetic isolated group','10000000-0000-4000-8000-000000000001');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name)
  select '20000000-0000-4000-8000-000000000001',id,
    case when id='10000000-0000-4000-8000-000000000001' then 'owner' else 'member' end,'Fixture'
  from auth.users where id in ('10000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003');

set local role authenticated;
do $$
declare
  owner_id constant uuid := '10000000-0000-4000-8000-000000000001';
  worker_id constant uuid := '10000000-0000-4000-8000-000000000002';
  other_id constant uuid := '10000000-0000-4000-8000-000000000003';
  outsider_id constant uuid := '10000000-0000-4000-8000-000000000004';
  team constant uuid := '20000000-0000-4000-8000-000000000001';
  review_task uuid;
  empty_task uuid;
  orphan_task uuid;
  n int;
begin
  perform set_config('request.jwt.claim.sub',worker_id::text,true);
  insert into public.ate_workspace_tasks(workspace_id,created_by,title,assigned_to)
    values(team,worker_id,'Ordinary',worker_id);
  update public.ate_workspace_tasks set completed=true where workspace_id=team and title='Ordinary';
  if not exists(select 1 from public.ate_workspace_tasks where workspace_id=team and title='Ordinary' and completed)
    then raise exception 'Ordinary completion regressed'; end if;
  review_task:=public.ate_create_review_task(team,'Review',null,worker_id);
  empty_task:=public.ate_create_review_task(team,'Claimable review',null,null);
  orphan_task:=public.ate_create_review_task(team,'Review with departing contributor',null,worker_id);
  begin
    perform public.ate_create_review_task(team,'No self-review',null,owner_id);
    raise exception 'Owner can be both assignee and reviewer';
  exception when invalid_parameter_value then null; end;
  begin
    update public.ate_workspace_tasks set completed=true where id=review_task;
    raise exception 'Review task accepted via ordinary completion';
  exception when insufficient_privilege then null; end;
  begin
    update public.ate_workspace_tasks set assigned_to=null where id=review_task;
    raise exception 'Non-owner unassigned a reviewed task';
  exception when insufficient_privilege then null; end;
  begin
    update public.ate_workspace_task_reviews set state='approved' where task_id=review_task;
    raise exception 'Review row updated directly';
  exception when insufficient_privilege then null; end;
  n:=public.ate_transition_task_review(team,review_task,'submit',0,'First result');
  if n<>1 or exists(select 1 from public.ate_workspace_tasks where id=review_task and completed)
    then raise exception 'Submission incorrectly marked complete'; end if;
  begin
    perform public.ate_transition_task_review(team,review_task,'approve',1,'Self-approval');
    raise exception 'Assignee approved own task';
  exception when insufficient_privilege then null; end;
  perform public.ate_transition_task_review(team,orphan_task,'submit',0,'Work before revocation');

  perform set_config('request.jwt.claim.sub',other_id::text,true);
  begin
    perform public.ate_transition_task_review(team,review_task,'approve',1,'Ordinary member');
    raise exception 'Ordinary member approved task';
  exception when insufficient_privilege then null; end;
  update public.ate_workspace_tasks set assigned_to=other_id where id=empty_task and assigned_to is null;
  if not exists(select 1 from public.ate_workspace_tasks where id=empty_task and assigned_to=other_id)
    then raise exception 'Eligible member cannot claim review task'; end if;

  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  if exists(select 1 from public.ate_workspace_task_reviews where task_id=review_task)
    or exists(select 1 from public.ate_workspace_task_review_events where task_id=review_task)
    then raise exception 'Outsider sees protected review data'; end if;
  begin
    perform public.ate_transition_task_review(team,review_task,'return',1,'Outsider');
    raise exception 'Outsider can return a review';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  n:=public.ate_transition_task_review(team,review_task,'return',1,'Please fix');
  if n<>2 then raise exception 'Return revision is incorrect'; end if;
  begin
    perform public.ate_transition_task_review(team,review_task,'approve',1,'Stale approval');
    raise exception 'Stale revision was accepted';
  exception when serialization_failure then null; end;

  perform set_config('request.jwt.claim.sub',worker_id::text,true);
  n:=public.ate_transition_task_review(team,review_task,'submit',2,'Revision after feedback');
  if n<>3 then raise exception 'Resubmission did not produce a new revision'; end if;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  n:=public.ate_transition_task_review(team,review_task,'approve',3,'Accepted');
  if n<>4 or not exists(select 1 from public.ate_workspace_tasks where id=review_task and completed)
    or (select count(*) from public.ate_workspace_task_review_events where task_id=review_task)<>4
    or not exists(select 1 from public.ate_workspace_task_review_events where task_id=review_task and note='Please fix')
    then raise exception 'Approval or immutable history missing'; end if;
  perform public.ate_revoke_workspace_member(team,worker_id);
  begin
    perform public.ate_transition_task_review(team,orphan_task,'approve',1,'No current contributor');
    raise exception 'Approved task of revoked contributor';
  exception when serialization_failure then null; end;
  n:=public.ate_transition_task_review(team,orphan_task,'return',1,'Needs a new assignee');
  if n<>2 then raise exception 'Owner cannot recover orphan submission'; end if;
  perform set_config('request.jwt.claim.sub',other_id::text,true);
  update public.ate_workspace_tasks set assigned_to=other_id where id=orphan_task and assigned_to is null;
  n:=public.ate_transition_task_review(team,orphan_task,'submit',2,'Reassigned contributor');
  if n<>3 then raise exception 'Reassignment failed'; end if;
  perform set_config('request.jwt.claim.sub',worker_id::text,true);
  if exists(select 1 from public.ate_workspace_task_review_events where task_id=review_task)
    then raise exception 'Revoked user can still access review history'; end if;
end;
$$;
rollback;
