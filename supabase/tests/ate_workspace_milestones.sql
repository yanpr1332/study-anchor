-- Only an isolated disposable DB with synthetic accounts. Roll back fixtures.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000031'),('10000000-0000-4000-8000-000000000032'),
 ('10000000-0000-4000-8000-000000000033');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000031','Synthetic team','10000000-0000-4000-8000-000000000031');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name)
values
 ('20000000-0000-4000-8000-000000000031','10000000-0000-4000-8000-000000000031','owner','Owner'),
 ('20000000-0000-4000-8000-000000000031','10000000-0000-4000-8000-000000000032','member','Member');
set local role authenticated;
do $$
declare
  owner_id constant uuid := '10000000-0000-4000-8000-000000000031';
  member_id constant uuid := '10000000-0000-4000-8000-000000000032';
  outsider_id constant uuid := '10000000-0000-4000-8000-000000000033';
  ws constant uuid := '20000000-0000-4000-8000-000000000031';
  milestone_id constant uuid := '40000000-0000-4000-8000-000000000031';
  week constant date := date '2026-12-28';
  result jsonb;
begin
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  result:=public.ate_workspace_milestone_week(ws,week,'add',milestone_id,'Deliver report',date '2027-01-03',null,null);
  if result->>'editable'<>'true' or result#>>'{items,0,dueDate}'<>'2027-01-03'
    or result is distinct from public.ate_workspace_milestone_week(ws,week,'add',milestone_id,'Deliver report',date '2027-01-03',null,null)
    then raise exception 'Owner creation, replay or civil date failed'; end if;
  result:=public.ate_workspace_milestone_week(ws,week+7,'list',null,null,null,null,null);
  if jsonb_array_length(result->'items')<>0 then raise exception 'Milestone leaked to a different week'; end if;
  begin
    perform public.ate_workspace_milestone_week(ws,week,'add',gen_random_uuid(),'Outside week',week+7,null,null);
    raise exception 'Date outside target week accepted';
  exception when invalid_parameter_value then null; end;

  perform set_config('request.jwt.claim.sub',member_id::text,true);
  result:=public.ate_workspace_milestone_week(ws,week,'list',null,null,null,null,null);
  if result->>'editable'<>'false' or jsonb_array_length(result->'items')<>1
    then raise exception 'Member read-only access incorrect'; end if;
  begin
    perform public.ate_workspace_milestone_week(ws,week,'set',milestone_id,null,null,true,0);
    raise exception 'Member completed milestone';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  if exists(select 1 from public.ate_workspace_milestones where id=milestone_id) then
    raise exception 'Outsider reads milestone'; end if;
  begin
    perform public.ate_workspace_milestone_week(ws,week,'list',null,null,null,null,null);
    raise exception 'Outsider RPC access accepted';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  result:=public.ate_workspace_milestone_week(ws,week,'set',milestone_id,null,null,true,0);
  if result#>>'{items,0,completed}'<>'true' or result#>>'{items,0,revision}'<>'1' then
    raise exception 'Owner completion state not recorded'; end if;
  begin
    perform public.ate_workspace_milestone_week(ws,week,'set',milestone_id,null,null,false,0);
    raise exception 'Stale milestone revision accepted';
  exception when serialization_failure then null; end;
  perform public.ate_revoke_workspace_member(ws,member_id);
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  if exists(select 1 from public.ate_workspace_milestones where id=milestone_id) then
    raise exception 'Revoked user retained milestone access'; end if;
end;
$$;
rollback;
