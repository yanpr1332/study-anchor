-- Disposable fixtures for receipt, membership, cross-protocol and journal behavior.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000501'),('10000000-0000-4000-8000-000000000502');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000501','Group A','10000000-0000-4000-8000-000000000501'),
 ('20000000-0000-4000-8000-000000000502','Group B','10000000-0000-4000-8000-000000000501');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000501','10000000-0000-4000-8000-000000000501','owner','Owner'),
 ('20000000-0000-4000-8000-000000000502','10000000-0000-4000-8000-000000000501','owner','Owner'),
 ('20000000-0000-4000-8000-000000000501','10000000-0000-4000-8000-000000000502','member','Member');
set local role authenticated;
do $$
declare
  own constant uuid:='10000000-0000-4000-8000-000000000501';
  member constant uuid:='10000000-0000-4000-8000-000000000502';
  ws constant uuid:='20000000-0000-4000-8000-000000000501';
  other constant uuid:='20000000-0000-4000-8000-000000000502';
  fileid constant uuid:='30000000-0000-4000-8000-000000000501';
  message constant uuid:='50000000-0000-4000-8000-000000000501';
  attachment constant uuid:='50000000-0000-4000-8000-000000000502';
  fresh constant uuid:='50000000-0000-4000-8000-000000000503';
  sample constant text:='AAEC/4A=';
  digest constant text:=encode(pg_catalog.sha256(decode(sample,'base64')),'hex');
  receipt jsonb;
begin
  begin
    perform public.ate_send_workspace_text_message(ws,fresh,'No JWT');
    raise exception 'Unauthenticated send accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',own::text,true);
  perform public.ate_workspace_file(ws,'upload',fileid,'team',null,'Sample.pdf',sample,digest);
  perform public.ate_send_workspace_file_message(ws,attachment,'Original',fileid);
  -- Existing desktop builds can still insert ordinary messages through REST.
  insert into public.ate_workspace_messages(workspace_id,author_id,body) values(ws,own,'Legacy');

  perform set_config('request.jwt.claim.sub',member::text,true);
  receipt:=public.ate_send_workspace_text_message(ws,message,'  Original  ');
  if receipt#>>'{message,id}' is distinct from message::text or
    receipt#>>'{message,body}' is distinct from 'Original' or
    receipt->>'accountId' is distinct from member::text or
    receipt is distinct from public.ate_send_workspace_text_message(ws,message,'Original')
    then raise exception 'Wrong or unstable text receipt'; end if;
  begin
    perform public.ate_send_workspace_text_message(ws,message,'Different');
    raise exception 'Draft content changed under same ID';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_send_workspace_file_message(ws,message,'Original',fileid);
    raise exception 'Attachment protocol accepted text-only ID';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_send_workspace_text_message(ws,fresh,E' \t\n ');
    raise exception 'Whitespace accepted as message';
  exception when invalid_parameter_value then null; end;

  perform set_config('request.jwt.claim.sub',own::text,true);
  begin
    perform public.ate_send_workspace_text_message(ws,message,'Original');
    raise exception 'Another member collected receipt';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_send_workspace_text_message(other,message,'Original');
    raise exception 'Duplicate ID crossed workspaces';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_send_workspace_text_message(ws,attachment,'Original');
    raise exception 'Text protocol accepted attachment ID';
  exception when insufficient_privilege then null; end;
  if not exists(select 1 from public.ate_workspace_messages where workspace_id=ws and body='Legacy') then
    raise exception 'Legacy channel changed';
  end if;
  perform set_config('request.jwt.claim.sub',member::text,true);
  perform public.ate_leave_workspace(ws);
  begin
    perform public.ate_send_workspace_text_message(ws,message,'Original');
    raise exception 'Former member collected receipt';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.ate_workspace_history where entity_id='50000000-0000-4000-8000-000000000501')<>1
   or exists(select 1 from public.ate_workspace_messages where id='50000000-0000-4000-8000-000000000503')
   then raise exception 'Unexpected duplicate or invalid write'; end if;
end $$;
rollback;
