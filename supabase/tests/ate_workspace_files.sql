-- Run only in a disposable database. All rows rolled back.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000071'),('10000000-0000-4000-8000-000000000072'),
 ('10000000-0000-4000-8000-000000000073'),('10000000-0000-4000-8000-000000000074');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000071','Team files A','10000000-0000-4000-8000-000000000071'),
 ('20000000-0000-4000-8000-000000000072','Team files B','10000000-0000-4000-8000-000000000074');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000071','10000000-0000-4000-8000-000000000071','owner','Owner'),
 ('20000000-0000-4000-8000-000000000071','10000000-0000-4000-8000-000000000072','member','Uploader'),
 ('20000000-0000-4000-8000-000000000071','10000000-0000-4000-8000-000000000073','member','Peer'),
 ('20000000-0000-4000-8000-000000000072','10000000-0000-4000-8000-000000000074','owner','Other team');
set local role authenticated;
do $$
declare
  owner_id constant uuid:='10000000-0000-4000-8000-000000000071';
  uploader constant uuid:='10000000-0000-4000-8000-000000000072';
  peer constant uuid:='10000000-0000-4000-8000-000000000073';
  outsider constant uuid:='10000000-0000-4000-8000-000000000074';
  ws constant uuid:='20000000-0000-4000-8000-000000000071';
  other constant uuid:='20000000-0000-4000-8000-000000000072';
  restricted constant uuid:='40000000-0000-4000-8000-000000000071';
  common constant uuid:='40000000-0000-4000-8000-000000000072';
  sample constant text:='AAEC/4A=';
  digest constant text:=encode(pg_catalog.sha256(decode(sample,'base64')),'hex');
  r jsonb;
begin
  perform set_config('request.jwt.claim.sub',uploader::text,true);
  r:=public.ate_workspace_file(ws,'upload',restricted,'owner','读书会','notes.txt',sample,digest);
  if r#>>'{items,0,uploaderId}' is distinct from uploader::text or r::text like '%base64%' or
    r is distinct from public.ate_workspace_file(ws,'upload',restricted,'owner','读书会','notes.txt',sample,digest)
    then raise exception 'Wrong receipt, exposed bytes, or non-idempotent upload'; end if;
  begin
    perform public.ate_workspace_file(ws,'upload',common,'team',null,'sample.pdf',sample,repeat('0',64));
    raise exception 'Accepted false checksum';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.ate_workspace_file(ws,'upload',common,'team','../Other','sample.pdf',sample,digest);
    raise exception 'Accepted folder path';
  exception when invalid_parameter_value then null; end;
  perform public.ate_workspace_file(ws,'upload',common,'team',null,'sample.pdf',sample,digest);
  perform set_config('request.jwt.claim.sub',peer::text,true);
  r:=public.ate_workspace_file(ws,'list',null,null,null,null,null,null);
  if jsonb_array_length(r->'items')<>1 or r#>>'{items,0,id}' is distinct from common::text
    then raise exception 'Restricted file metadata leaked'; end if;
  r:=public.ate_workspace_file(ws,'download',common,null,null,null,null,null);
  if r->>'base64' is distinct from sample or r->>'sha256' is distinct from digest then raise exception 'Wrong bytes'; end if;
  begin
    perform public.ate_workspace_file(ws,'download',restricted,null,null,null,null,null);
    raise exception 'Restricted file leaked';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_workspace_file(ws,'withdraw',common,null,null,null,null,null);
    raise exception 'Non-owner withdrew another member file';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.ate_workspace_files;
    raise exception 'Table read accessible directly';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  begin
    perform public.ate_workspace_file(ws,'list',null,null,null,null,null,null);
    raise exception 'Outsider listed team';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_workspace_file(other,'download',common,null,null,null,null,null);
    raise exception 'File ID bypassed workspace boundary';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  r:=public.ate_workspace_file(ws,'download',restricted,null,null,null,null,null);
  if r->>'base64' is distinct from sample then raise exception 'Owner could not load restricted file'; end if;
  perform public.ate_revoke_workspace_member(ws,peer);
  perform set_config('request.jwt.claim.sub',peer::text,true);
  begin
    perform public.ate_workspace_file(ws,'download',common,null,null,null,null,null);
    raise exception 'Revoked member retained download permission';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.ate_workspace_file(ws,'withdraw',common,null,null,null,null,null);
  perform set_config('request.jwt.claim.sub',uploader::text,true);
  begin
    perform public.ate_workspace_file(ws,'upload',common,'team',null,'sample.pdf',sample,digest);
    raise exception 'Restored a withdrawn ID';
  exception when insufficient_privilege then null; end;
end;
$$;
reset role;
do $$
begin
  if not exists(select 1 from public.ate_workspace_files where withdrawn and filename is null and content is null and sha256 is null)
    then raise exception 'Withdrawal did not clear bytes'; end if;
end;
$$;
rollback;
