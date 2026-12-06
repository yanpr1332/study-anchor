-- Isolated transaction; four fake accounts and two workspaces, no live cloud.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000101'),('10000000-0000-4000-8000-000000000102'),
 ('10000000-0000-4000-8000-000000000103'),('10000000-0000-4000-8000-000000000104');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000101','Collections A','10000000-0000-4000-8000-000000000101'),
 ('20000000-0000-4000-8000-000000000102','Collections B','10000000-0000-4000-8000-000000000104');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000101','owner','Owner'),
 ('20000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000102','member','Author'),
 ('20000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000103','member','Peer'),
 ('20000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000104','owner','Other');
set local role authenticated;
do $$
declare
  own constant uuid:='10000000-0000-4000-8000-000000000101';
  author constant uuid:='10000000-0000-4000-8000-000000000102';
  peer constant uuid:='10000000-0000-4000-8000-000000000103';
  outsider constant uuid:='10000000-0000-4000-8000-000000000104';
  ws constant uuid:='20000000-0000-4000-8000-000000000101';
  other constant uuid:='20000000-0000-4000-8000-000000000102';
  one constant uuid:='40000000-0000-4000-8000-000000000101';
  two constant uuid:='40000000-0000-4000-8000-000000000102';
  single constant uuid:='40000000-0000-4000-8000-000000000103';
  data constant jsonb:='[{"sourceKind":"document","title":"D","excerpt":"First"},{"sourceKind":"node","title":"N","excerpt":"Second"}]';
  r jsonb;
begin
  perform set_config('request.jwt.claim.sub',author::text,true);
  r:=public.ate_knowledge_collection(ws,'share',one,'owner','Restricted',data);
  if r#>'{items,0,entries}' is distinct from data or r is distinct from
    public.ate_knowledge_collection(ws,'share',one,'owner','Restricted',data) then raise exception 'Not atomic or not idempotent'; end if;
  begin
    perform public.ate_knowledge_collection(ws,'share',one,'all','Restricted',data);
    raise exception 'Replay changed visibility';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ate_knowledge_collection(ws,'share',two,'all','Invalid',
      jsonb_set(data,'{1}',(data->1)||'{"sourcePath":"private"}'::jsonb));
    raise exception 'Private metadata was accepted';
  exception when invalid_parameter_value then null; end;
  perform public.ate_knowledge_collection(ws,'share',two,'all','Team',data);
  perform public.ate_workspace_knowledge_share(ws,'share',single,'document','all','Legacy','Single item');
  perform set_config('request.jwt.claim.sub',peer::text,true);
  r:=public.ate_knowledge_collection(ws,'list',null,null,null,null);
  if jsonb_array_length(r->'items')<>1 or r#>>'{items,0,id}' is distinct from two::text then
    raise exception 'Collection audience leaked'; end if;
  r:=public.ate_workspace_knowledge_share(ws,'list',null,null,null,null,null);
  if jsonb_array_length(r->'items')<>1 or r#>>'{items,0,id}' is distinct from single::text then
    raise exception 'Legacy shares got collection payload'; end if;
  begin
    perform 1 from public.ate_workspace_knowledge_collections;
    raise exception 'Base table visible';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  r:=public.ate_knowledge_collection(other,'list',null,null,null,null);
  if jsonb_array_length(r->'items')<>0 then raise exception 'Other team collection leaked'; end if;
  begin
    perform public.ate_knowledge_collection(ws,'list',null,null,null,null);
    raise exception 'Outsider can list team collections';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',own::text,true);
  r:=public.ate_knowledge_collection(ws,'list',null,null,null,null);
  if jsonb_array_length(r->'items')<>2 then raise exception 'Owner lacks intended access'; end if;
  begin
    perform public.ate_knowledge_collection(ws,'withdraw',one,null,null,null);
    raise exception 'Owner can withdraw other publisher collection';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',author::text,true);
  perform public.ate_knowledge_collection(ws,'withdraw',one,null,null,null);
  begin
    perform public.ate_knowledge_collection(ws,'share',one,'owner','Restricted',data);
    raise exception 'Old request resurrected a collection';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',own::text,true);
  perform public.ate_revoke_workspace_member(ws,author);
  r:=public.ate_knowledge_collection(ws,'list',null,null,null,null);
  if jsonb_array_length(r->'items')<>0 then raise exception 'Author removal left collection content'; end if;
end;
$$;
reset role;
do $$
begin
  if (select count(*) from public.ate_workspace_knowledge_collections where withdrawn and entries is null and title is null)<>2
    then raise exception 'Revoked collection retained text'; end if;
end;
$$;
rollback;
