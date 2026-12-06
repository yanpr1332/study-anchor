-- Disposable database only. Synthetic workspace and data roll back.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000021'),('10000000-0000-4000-8000-000000000022'),
 ('10000000-0000-4000-8000-000000000023'),('10000000-0000-4000-8000-000000000024');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000021','Checklist workspace','10000000-0000-4000-8000-000000000021');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name)
  select '20000000-0000-4000-8000-000000000021',id,
    case when id='10000000-0000-4000-8000-000000000021' then 'owner' else 'member' end,'Fixture'
  from auth.users where id in ('10000000-0000-4000-8000-000000000021',
    '10000000-0000-4000-8000-000000000022','10000000-0000-4000-8000-000000000023');
set local role authenticated;
do $$
declare
  owner_id constant uuid := '10000000-0000-4000-8000-000000000021';
  member_id constant uuid := '10000000-0000-4000-8000-000000000022';
  peer_id constant uuid := '10000000-0000-4000-8000-000000000023';
  outsider_id constant uuid := '10000000-0000-4000-8000-000000000024';
  ws constant uuid := '20000000-0000-4000-8000-000000000021';
  child constant uuid := '40000000-0000-4000-8000-000000000021';
  review_task uuid;
  result jsonb;
begin
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  review_task:=public.ate_create_review_task(ws,'Reviewable checklist',null,member_id);

  perform set_config('request.jwt.claim.sub',member_id::text,true);
  result:=public.ate_task_checklist(ws,review_task,'add',child,'Collect feedback',null,null);
  if result->>'editable'<>'true' or jsonb_array_length(result->'items')<>1
    then raise exception 'Assignee cannot add checklist item'; end if;
  if result is distinct from public.ate_task_checklist(ws,review_task,'add',child,'Collect feedback',null,null)
    then raise exception 'Checklist add replay duplicated the item'; end if;
  result:=public.ate_task_checklist(ws,review_task,'set',child,null,true,0);
  if result#>>'{items,0,revision}'<>'1' or result#>>'{items,0,done}'<>'true'
    or exists(select 1 from public.ate_workspace_tasks where id=review_task and completed) then
    raise exception 'Child update failed or completed its parent';
  end if;
  begin
    perform public.ate_task_checklist(ws,review_task,'set',child,null,false,0);
    raise exception 'Old revision changed child';
  exception when serialization_failure then null; end;

  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  result:=public.ate_task_checklist(ws,review_task,'list',null,null,null,null);
  if result->>'editable'<>'false' or jsonb_array_length(result->'items')<>1
    then raise exception 'Teammate cannot inspect read-only checklist'; end if;
  begin
    perform public.ate_task_checklist(ws,review_task,'remove',child,null,null,1);
    raise exception 'Teammate changed a child';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  if exists(select 1 from public.ate_workspace_task_checklist where id=child) then
    raise exception 'Outsider sees checklist';
  end if;
  begin
    perform public.ate_task_checklist(ws,review_task,'list',null,null,null,null);
    raise exception 'Outsider can load checklist';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',member_id::text,true);
  perform public.ate_transition_task_review(ws,review_task,'submit',0,'Review result');
  begin
    perform public.ate_task_checklist(ws,review_task,'set',child,null,false,1);
    raise exception 'Checklist changed while under review';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.ate_transition_task_review(ws,review_task,'return',1,'Update steps');
  result:=public.ate_task_checklist(ws,review_task,'remove',child,null,null,1);
  if jsonb_array_length(result->'items')<>0 then raise exception 'Owner cannot remove child'; end if;
  for i in 1..30 loop
    perform public.ate_task_checklist(ws,review_task,'add',gen_random_uuid(),'New step '||i,null,null);
  end loop;
  begin
    perform public.ate_task_checklist(ws,review_task,'add',gen_random_uuid(),'Over limit',null,null);
    raise exception 'Checklist limit not enforced';
  exception when invalid_parameter_value then null; end;
  perform public.ate_revoke_workspace_member(ws,member_id);
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  if exists(select 1 from public.ate_workspace_task_checklist where task_id=review_task) then
    raise exception 'Revoked member retains children';
  end if;
end;
$$;
rollback;
