-- Disposable database integration test, rolled back at the end.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000091'),('10000000-0000-4000-8000-000000000092'),
 ('10000000-0000-4000-8000-000000000093'),('10000000-0000-4000-8000-000000000094'),
 ('10000000-0000-4000-8000-000000000095');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000091','Editing test A','10000000-0000-4000-8000-000000000091'),
 ('20000000-0000-4000-8000-000000000092','Editing test B','10000000-0000-4000-8000-000000000095');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000091','10000000-0000-4000-8000-000000000091','owner','Owner'),
 ('20000000-0000-4000-8000-000000000091','10000000-0000-4000-8000-000000000092','member','Author'),
 ('20000000-0000-4000-8000-000000000091','10000000-0000-4000-8000-000000000093','member','One'),
 ('20000000-0000-4000-8000-000000000091','10000000-0000-4000-8000-000000000094','member','Two'),
 ('20000000-0000-4000-8000-000000000092','10000000-0000-4000-8000-000000000095','owner','Other');
set local role authenticated;
do $$
declare
  owner_id constant uuid:='10000000-0000-4000-8000-000000000091';
  author constant uuid:='10000000-0000-4000-8000-000000000092';
  editor constant uuid:='10000000-0000-4000-8000-000000000093';
  second constant uuid:='10000000-0000-4000-8000-000000000094';
  outsider constant uuid:='10000000-0000-4000-8000-000000000095';
  ws constant uuid:='20000000-0000-4000-8000-000000000091';
  other constant uuid:='20000000-0000-4000-8000-000000000092';
  doc constant uuid:='40000000-0000-4000-8000-000000000091';
  r jsonb;
begin
  perform set_config('request.jwt.claim.sub',author::text,true);
  perform public.ate_workspace_knowledge_share(ws,'share',doc,'document','member','Shared copy','Original preview');
  r:=public.ate_workspace_knowledge_edit(ws,'list',null,null,null,null,null);
  if r#>>'{items,0,mayEdit}' is distinct from 'false' or r#>>'{items,0,revision}' is distinct from '0'
    then raise exception 'New share was not initially read-only'; end if;
  perform set_config('request.jwt.claim.sub',editor::text,true);
  begin
    perform public.ate_workspace_knowledge_edit(ws,'set_access',doc,0,true,null,null);
    raise exception 'Reader could grant edit';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_workspace_knowledge_edit(ws,'edit',doc,0,null,'Title','Body');
    raise exception 'Default reader could edit';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',author::text,true);
  perform public.ate_workspace_knowledge_edit(ws,'set_access',doc,0,true,null,null);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  r:=public.ate_workspace_knowledge_edit(ws,'list',null,null,null,null,null);
  if jsonb_array_length(r->'items')<>0 then raise exception 'Owner received ordinary-member content'; end if;
  begin
    perform public.ate_workspace_knowledge_edit(ws,'edit',doc,1,null,'Title','Body');
    raise exception 'Owner outside audience edited';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  begin
    perform public.ate_workspace_knowledge_edit(ws,'list',null,null,null,null,null);
    raise exception 'Non-member read a shared copy';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_workspace_knowledge_edit(other,'edit',doc,1,null,'Title','Body');
    raise exception 'Other team edited share by ID';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',editor::text,true);
  r:=public.ate_workspace_knowledge_edit(ws,'edit',doc,1,null,'Title','Edited copy');
  if r->>'status' is distinct from 'ready' or r#>>'{items,0,revision}' is distinct from '2' then raise exception 'Edit refused'; end if;
  perform set_config('request.jwt.claim.sub',second::text,true);
  r:=public.ate_workspace_knowledge_edit(ws,'edit',doc,1,null,'Title','Overwriting draft');
  if r->>'status' is distinct from 'conflict' or r#>>'{items,0,excerpt}' is distinct from 'Edited copy'
    then raise exception 'Stale write not rejected'; end if;
  r:=public.ate_workspace_knowledge_share(ws,'list',null,null,null,null,null);
  if r#>>'{items,0,excerpt}' is distinct from 'Edited copy' or (r->'items'->0) ? 'mayEdit'
    then raise exception 'Legacy list protocol changed'; end if;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.ate_revoke_workspace_member(ws,editor);
  perform set_config('request.jwt.claim.sub',editor::text,true);
  begin
    perform public.ate_workspace_knowledge_edit(ws,'edit',doc,2,null,'Title','Body');
    raise exception 'Former member can edit';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',author::text,true);
  perform public.ate_workspace_knowledge_edit(ws,'set_access',doc,2,false,null,null);
  perform set_config('request.jwt.claim.sub',second::text,true);
  begin
    perform public.ate_workspace_knowledge_edit(ws,'edit',doc,3,null,'Title','Body');
    raise exception 'Read-only downgrade not enforced';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',author::text,true);
  perform public.ate_workspace_knowledge_edit(ws,'set_access',doc,3,true,null,null);
  perform public.ate_workspace_knowledge_share(ws,'withdraw',doc,null,null,null,null);
  perform set_config('request.jwt.claim.sub',second::text,true);
  begin
    perform public.ate_workspace_knowledge_edit(ws,'edit',doc,4,null,'Title','Body');
    raise exception 'Withdrawn copy can still be edited';
  exception when insufficient_privilege then null; end;
  r:=public.ate_workspace_knowledge_edit(ws,'list',null,null,null,null,null);
  if jsonb_array_length(r->'items')<>0 then raise exception 'Revoked content still returned'; end if;
end;
$$;
rollback;
