-- Disposable DB only, all synthetic rows rolled back.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000051'),('10000000-0000-4000-8000-000000000052'),
 ('10000000-0000-4000-8000-000000000053'),('10000000-0000-4000-8000-000000000054'),
 ('10000000-0000-4000-8000-000000000055');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000051','Synthetic group','10000000-0000-4000-8000-000000000051');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name)
  select '20000000-0000-4000-8000-000000000051',id,
    case when id='10000000-0000-4000-8000-000000000051' then 'owner' else 'member' end,'Fixture'
  from auth.users where id in ('10000000-0000-4000-8000-000000000051',
    '10000000-0000-4000-8000-000000000052','10000000-0000-4000-8000-000000000053',
    '10000000-0000-4000-8000-000000000054');
set local role authenticated;
do $$
declare
  owner_id constant uuid := '10000000-0000-4000-8000-000000000051';
  lead_id constant uuid := '10000000-0000-4000-8000-000000000052';
  co_a constant uuid := '10000000-0000-4000-8000-000000000053';
  co_b constant uuid := '10000000-0000-4000-8000-000000000054';
  outsider constant uuid := '10000000-0000-4000-8000-000000000055';
  ws constant uuid := '20000000-0000-4000-8000-000000000051';
  empty constant uuid[] := array[]::uuid[];
  task uuid;
  r jsonb;
begin
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  task:=public.ate_create_review_task(ws,'Collaborative review task',null,lead_id);
  r:=public.ate_replace_task_participants(ws,task,empty,array[co_a,co_b]);
  if r->'participantIds'<>to_jsonb(array[co_a,co_b]) then raise exception 'Two participants not written'; end if;
  begin
    perform public.ate_replace_task_participants(ws,task,empty,array[co_b]);
    raise exception 'Stale roster overwrote a new change';
  exception when serialization_failure then null; end;
  begin
    perform public.ate_replace_task_participants(ws,task,array[co_a,co_b],array[outsider]);
    raise exception 'Outsider was assigned';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.ate_replace_task_participants(ws,task,array[co_a,co_b],array[owner_id]);
    raise exception 'Reviewer was invited to execute a task';
  exception when invalid_parameter_value then null; end;

  perform set_config('request.jwt.claim.sub',co_a::text,true);
  r:=public.ate_my_workspace_tasks_v2();
  if jsonb_array_length(r)<>1 or r#>>'{0,role}'<>'participant' or r#>>'{0,assigned_to}'<>lead_id::text
    then raise exception 'Participant did not see the original task'; end if;
  begin
    perform public.ate_transition_task_review(ws,task,'submit',0,'Unauthorized submission');
    raise exception 'Participation granted main submission authority';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_replace_task_participants(ws,task,array[co_a,co_b],empty);
    raise exception 'Participant edited roster';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  if jsonb_array_length(public.ate_my_workspace_tasks_v2())<>0 or
     exists(select 1 from public.ate_workspace_task_participants where task_id=task) then
    raise exception 'Outsider sees participants or tasks';
  end if;

  perform set_config('request.jwt.claim.sub',lead_id::text,true);
  r:=public.ate_my_workspace_tasks_v2();
  if r#>>'{0,role}'<>'primary' then raise exception 'Primary task missing'; end if;
  perform public.ate_transition_task_review(ws,task,'submit',0,'Ready for review');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  begin
    perform public.ate_replace_task_participants(ws,task,array[co_a,co_b],empty);
    raise exception 'Roster modified pending review';
  exception when insufficient_privilege then null; end;
  perform public.ate_revoke_workspace_member(ws,co_a);
  if exists(select 1 from public.ate_workspace_task_participants where task_id=task and user_id=co_a)
    then raise exception 'Revoked participant still assigned'; end if;
end;
$$;
rollback;
