-- Disposable database integration fixture. Everything is rolled back.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000081'),('10000000-0000-4000-8000-000000000082'),
 ('10000000-0000-4000-8000-000000000083'),('10000000-0000-4000-8000-000000000084'),
 ('10000000-0000-4000-8000-000000000085');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000081','A','10000000-0000-4000-8000-000000000081'),
 ('20000000-0000-4000-8000-000000000082','B','10000000-0000-4000-8000-000000000085');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000081','10000000-0000-4000-8000-000000000081','owner','Owner'),
 ('20000000-0000-4000-8000-000000000081','10000000-0000-4000-8000-000000000082','member','Lead'),
 ('20000000-0000-4000-8000-000000000081','10000000-0000-4000-8000-000000000083','member','Participant'),
 ('20000000-0000-4000-8000-000000000081','10000000-0000-4000-8000-000000000084','member','Reader'),
 ('20000000-0000-4000-8000-000000000082','10000000-0000-4000-8000-000000000085','owner','Other');
set local role authenticated;
do $$
declare
  owner_id constant uuid:='10000000-0000-4000-8000-000000000081';
  lead constant uuid:='10000000-0000-4000-8000-000000000082';
  part constant uuid:='10000000-0000-4000-8000-000000000083';
  reader constant uuid:='10000000-0000-4000-8000-000000000084';
  other_owner constant uuid:='10000000-0000-4000-8000-000000000085';
  ws constant uuid:='20000000-0000-4000-8000-000000000081';
  other constant uuid:='20000000-0000-4000-8000-000000000082';
  common constant uuid:='40000000-0000-4000-8000-000000000081';
  restricted constant uuid:='40000000-0000-4000-8000-000000000082';
  foreign_file constant uuid:='40000000-0000-4000-8000-000000000083';
  link constant uuid:='50000000-0000-4000-8000-000000000081';
  link2 constant uuid:='50000000-0000-4000-8000-000000000082';
  sample constant text:='AAEC/4A=';
  digest constant text:=encode(pg_catalog.sha256(decode(sample,'base64')),'hex');
  task uuid; another uuid; r jsonb;
begin
  perform set_config('request.jwt.claim.sub',other_owner::text,true);
  perform public.ate_workspace_file(other,'upload',foreign_file,'team',null,'Other.pdf',sample,digest);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  task:=public.ate_create_review_task(ws,'Review',null,lead);
  another:=public.ate_create_review_task(ws,'Other task',null,lead);
  perform public.ate_replace_task_participants(ws,task,'{}',array[part]);
  perform public.ate_workspace_file(ws,'upload',common,'team','Shared','Read.pdf',sample,digest);
  perform public.ate_workspace_file(ws,'upload',restricted,'owner',null,'Restricted.pdf',sample,digest);
  r:=public.ate_task_attachments(ws,task,'options',null,null);
  if jsonb_array_length(r->'options')<>1 or r#>>'{options,0,fileId}' is distinct from common::text then
    raise exception 'Restricted or cross-team files in candidates';
  end if;
  begin
    perform public.ate_task_attachments(ws,task,'attach',link,restricted);
    raise exception 'Restricted file can be attached';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_task_attachments(ws,task,'attach',link,foreign_file);
    raise exception 'Cross-team file can be attached';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',part::text,true);
  r:=public.ate_task_attachments(ws,task,'attach',link,common);
  if r#>>'{items,0,id}' is distinct from link::text or r is distinct from
    public.ate_task_attachments(ws,task,'attach',link,common) then raise exception 'Participant attachment did not verify'; end if;
  perform set_config('request.jwt.claim.sub',reader::text,true);
  r:=public.ate_task_attachments(ws,task,'list',null,null);
  if r#>>'{items,0,filename}' is distinct from 'Read.pdf' or r->>'editable'<>'false' then
    raise exception 'Reader cannot see correct attachment';
  end if;
  r:=public.ate_task_attachments(ws,task,'download',link,null);
  if r->>'base64' is distinct from sample or r->>'taskId' is distinct from task::text then raise exception 'Bad receipt'; end if;
  begin
    perform public.ate_task_attachments(ws,another,'download',link,null);
    raise exception 'Attachment ID read from unrelated task';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_task_attachments(ws,task,'detach',link,null);
    raise exception 'Reader detached attachment';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.ate_workspace_task_attachments;
    raise exception 'Unexpected direct table access';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',lead::text,true);
  perform public.ate_transition_task_review(ws,task,'submit',0,'Read attachment');
  begin
    perform public.ate_task_attachments(ws,task,'detach',link,null);
    raise exception 'Could remove submitted evidence';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.ate_transition_task_review(ws,task,'return',1,'More work');
  perform public.ate_task_attachments(ws,task,'detach',link,null);
  perform public.ate_task_attachments(ws,task,'detach',link,null);
  r:=public.ate_workspace_file(ws,'download',common,null,null,null,null,null);
  if r->>'base64' is distinct from sample then raise exception 'Detach removed the shared file'; end if;
  begin
    perform public.ate_task_attachments(ws,task,'download',link,null);
    raise exception 'Detached link still resolves';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',part::text,true);
  begin
    perform public.ate_task_attachments(ws,task,'attach',link,common);
    raise exception 'Old mutation resurrected a detached link';
  exception when insufficient_privilege then null; end;
  perform public.ate_task_attachments(ws,task,'attach',link2,common);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.ate_revoke_workspace_member(ws,reader);
  perform set_config('request.jwt.claim.sub',reader::text,true);
  begin
    perform public.ate_task_attachments(ws,task,'download',link2,null);
    raise exception 'Revoked reader retained access';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.ate_workspace_file(ws,'withdraw',common,null,null,null,null,null);
  r:=public.ate_task_attachments(ws,task,'list',null,null);
  if jsonb_array_length(r->'items')<>0 then raise exception 'Revoked file leaked through tasks'; end if;
end;
$$;
rollback;
