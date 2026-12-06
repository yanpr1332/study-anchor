-- Disposable PostgreSQL only, after workspace, member revocation and comments.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000011'),('10000000-0000-4000-8000-000000000012'),
 ('10000000-0000-4000-8000-000000000013');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000011','Workspace A','10000000-0000-4000-8000-000000000011'),
 ('20000000-0000-4000-8000-000000000012','Workspace B','10000000-0000-4000-8000-000000000013');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000011','owner','Owner A'),
 ('20000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000012','member','Member A'),
 ('20000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000013','owner','Owner B');
insert into public.ate_workspace_tasks(id,workspace_id,created_by,title) values
 ('30000000-0000-4000-8000-000000000011','20000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000011','Task A'),
 ('30000000-0000-4000-8000-000000000012','20000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000013','Task B');
set local role authenticated;
do $$
declare
  owner_id constant uuid := '10000000-0000-4000-8000-000000000011';
  member_id constant uuid := '10000000-0000-4000-8000-000000000012';
  outsider_id constant uuid := '10000000-0000-4000-8000-000000000013';
  ws constant uuid := '20000000-0000-4000-8000-000000000011';
  task constant uuid := '30000000-0000-4000-8000-000000000011';
  other_task constant uuid := '30000000-0000-4000-8000-000000000012';
  comment_id constant uuid := '40000000-0000-4000-8000-000000000011';
  result jsonb;
begin
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  result:=public.ate_add_task_comment(ws,task,comment_id,'  Synthetic feedback  ');
  if result->>'author_id'<>member_id::text or result->>'body'<>'Synthetic feedback' then
    raise exception 'Task comment did not use verified author/body';
  end if;
  if public.ate_add_task_comment(ws,task,comment_id,'Synthetic feedback') is distinct from result
     or (select count(*) from public.ate_workspace_task_comments where task_id=task)<>1 then
    raise exception 'Receipt replay duplicated a comment';
  end if;
  begin
    perform public.ate_add_task_comment(ws,task,comment_id,'Overwrote original');
    raise exception 'Idempotent comment altered';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_add_task_comment(ws,other_task,comment_id,'Cross workspace');
    raise exception 'Cross-workspace task association accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.ate_workspace_task_comments(id,task_id,workspace_id,author_id,body)
      values('40000000-0000-4000-8000-000000000012',task,ws,owner_id,'Impersonation');
    raise exception 'Direct forged comment was accepted';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  if exists(select 1 from public.ate_workspace_task_comments where task_id=task) then
    raise exception 'Outsider sees comments';
  end if;
  begin
    perform public.ate_add_task_comment(ws,task,comment_id,'Synthetic feedback');
    raise exception 'Outsider received a comment receipt';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if not exists(select 1 from public.ate_workspace_task_comments where task_id=task and author_id=member_id) then
    raise exception 'Other authorized members cannot read comment';
  end if;
  perform public.ate_revoke_workspace_member(ws,member_id);
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  if exists(select 1 from public.ate_workspace_task_comments where task_id=task) then
    raise exception 'Revoked member retains access';
  end if;
  begin
    perform public.ate_add_task_comment(ws,task,comment_id,'Synthetic feedback');
    raise exception 'Revoked member received a comment receipt';
  exception when insufficient_privilege then null; end;
end;
$$;
rollback;
