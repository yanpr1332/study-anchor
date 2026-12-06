-- Disposable fixture for atomic sends, journal compatibility and permission scopes.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000111'),('10000000-0000-4000-8000-000000000112'),
 ('10000000-0000-4000-8000-000000000113');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000111','Chat A','10000000-0000-4000-8000-000000000111'),
 ('20000000-0000-4000-8000-000000000112','Chat B','10000000-0000-4000-8000-000000000113');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000111','10000000-0000-4000-8000-000000000111','owner','Owner'),
 ('20000000-0000-4000-8000-000000000111','10000000-0000-4000-8000-000000000112','member','Peer'),
 ('20000000-0000-4000-8000-000000000112','10000000-0000-4000-8000-000000000113','owner','Other');
set local role authenticated;
do $$
declare
 own constant uuid:='10000000-0000-4000-8000-000000000111';
 peer constant uuid:='10000000-0000-4000-8000-000000000112';
 external_actor constant uuid:='10000000-0000-4000-8000-000000000113';
 ws constant uuid:='20000000-0000-4000-8000-000000000111';
 other constant uuid:='20000000-0000-4000-8000-000000000112';
 common constant uuid:='40000000-0000-4000-8000-000000000111';
 restricted constant uuid:='40000000-0000-4000-8000-000000000112';
 msg constant uuid:='50000000-0000-4000-8000-000000000111';
 invalid constant uuid:='50000000-0000-4000-8000-000000000112';
 sample constant text:='AAEC/4A=';
 digest constant text:=encode(pg_catalog.sha256(decode(sample,'base64')),'hex');
 r jsonb;
begin
 perform set_config('request.jwt.claim.sub',own::text,true);
 perform public.ate_workspace_file(ws,'upload',common,'team',null,'Review.pdf',sample,digest);
 perform public.ate_workspace_file(ws,'upload',restricted,'owner',null,'Restricted.pdf',sample,digest);
 begin
   perform public.ate_send_workspace_file_message(ws,invalid,'Should not appear',restricted);
   raise exception 'Restricted file accepted';
 exception when insufficient_privilege then null; end;
 if exists(select 1 from public.ate_workspace_messages where id=invalid) then raise exception 'Partial text-only send'; end if;
 r:=public.ate_send_workspace_file_message(ws,msg,'Team file',common);
 if r#>>'{message,id}' is distinct from msg::text or r is distinct from
   public.ate_send_workspace_file_message(ws,msg,'Team file',common) then raise exception 'No stable signed-in receipt'; end if;
 begin
   perform public.ate_send_workspace_file_message(ws,msg,'Changed content',common);
   raise exception 'Reused message ID to change content';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',peer::text,true);
 r:=public.ate_workspace_message_files(ws,array[msg,invalid],null);
 if jsonb_array_length(r->'items')<>1 or r#>>'{items,0,filename}' is distinct from 'Review.pdf'
   then raise exception 'Wrong file metadata'; end if;
 r:=public.ate_workspace_message_files(ws,null,msg);
 if r->>'base64' is distinct from sample or r->>'messageId' is distinct from msg::text
   then raise exception 'Wrong downloaded bytes or message scope'; end if;
 begin
   perform public.ate_send_workspace_file_message(ws,msg,'Team file',common);
   raise exception 'Another account claimed the message receipt';
 exception when insufficient_privilege then null; end;

 perform set_config('request.jwt.claim.sub',external_actor::text,true);
 r:=public.ate_workspace_message_files(other,array[msg],null);
 if jsonb_array_length(r->'items')<>0 then raise exception 'Cross-workspace metadata'; end if;
 begin
   perform public.ate_workspace_message_files(ws,null,msg);
   raise exception 'Outsider read file';
 exception when insufficient_privilege then null; end;
 begin
   perform public.ate_send_workspace_file_message(other,invalid,'Cross workspace',common);
   raise exception 'Cross-workspace reference accepted';
 exception when insufficient_privilege then null; end;

 perform set_config('request.jwt.claim.sub',own::text,true);
 perform public.ate_revoke_workspace_member(ws,peer);
 perform set_config('request.jwt.claim.sub',peer::text,true);
 begin
   perform public.ate_workspace_message_files(ws,null,msg);
   raise exception 'Revoked member read file';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',own::text,true);
 perform public.ate_workspace_file(ws,'withdraw',common,null,null,null,null,null);
 r:=public.ate_workspace_message_files(ws,array[msg],null);
 if jsonb_array_length(r->'items')<>0 then raise exception 'Revoked file details still available'; end if;
 if (select body from public.ate_workspace_messages where id=msg) is distinct from 'Team file'
   then raise exception 'Removing the file changed legacy chat message'; end if;
end;
$$;
reset role;
do $$
begin
 if (select count(*) from public.ate_workspace_history where entity_id='50000000-0000-4000-8000-000000000111' and kind='message')<>1
   then raise exception 'Idempotent resend produced multiple history events'; end if;
end;
$$;
rollback;
