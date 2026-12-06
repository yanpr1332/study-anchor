-- Disposable PostgreSQL-only integration fixture with synthetic users. No real project.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000061'),('10000000-0000-4000-8000-000000000062'),
 ('10000000-0000-4000-8000-000000000063'),('10000000-0000-4000-8000-000000000064');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000061','Knowledge A','10000000-0000-4000-8000-000000000061'),
 ('20000000-0000-4000-8000-000000000062','Knowledge B','10000000-0000-4000-8000-000000000061');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000061','10000000-0000-4000-8000-000000000061','owner','Owner'),
 ('20000000-0000-4000-8000-000000000061','10000000-0000-4000-8000-000000000062','member','Author'),
 ('20000000-0000-4000-8000-000000000061','10000000-0000-4000-8000-000000000063','member','Teammate'),
 ('20000000-0000-4000-8000-000000000062','10000000-0000-4000-8000-000000000061','owner','Owner'),
 ('20000000-0000-4000-8000-000000000062','10000000-0000-4000-8000-000000000064','member','Other team');
set local role authenticated;
do $$
declare
  own constant uuid:='10000000-0000-4000-8000-000000000061';
  author constant uuid:='10000000-0000-4000-8000-000000000062';
  peer constant uuid:='10000000-0000-4000-8000-000000000063';
  outsider constant uuid:='10000000-0000-4000-8000-000000000064';
  ws constant uuid:='20000000-0000-4000-8000-000000000061';
  other constant uuid:='20000000-0000-4000-8000-000000000062';
  doc constant uuid:='40000000-0000-4000-8000-000000000061';
  node constant uuid:='40000000-0000-4000-8000-000000000062';
  team constant uuid:='40000000-0000-4000-8000-000000000063';
  r jsonb;
begin
  perform set_config('request.jwt.claim.sub',author::text,true);
  r:=public.ate_workspace_knowledge_share(ws,'share',doc,'document','owner','Document','Owner text');
  if r#>>'{items,0,authorId}' is distinct from author::text or
     r is distinct from public.ate_workspace_knowledge_share(ws,'share',doc,'document','owner','Document','Owner text')
    then raise exception 'Share did not bind publisher or was not idempotent'; end if;
  perform public.ate_workspace_knowledge_share(ws,'share',node,'node','member','Node','Member text');
  perform public.ate_workspace_knowledge_share(ws,'share',team,'node','all','All','Team text');
  begin
    perform public.ate_workspace_knowledge_share(ws,'share',doc,'document','all','Document','Owner text');
    raise exception 'Replay silently expanded audience';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',peer::text,true);
  r:=public.ate_workspace_knowledge_share(ws,'list',null,null,null,null,null);
  if jsonb_array_length(r->'items')<>2 or r::text like '%Owner text%' then
    raise exception 'Member scope wrong';
  end if;
  begin
    perform 1 from public.ate_workspace_knowledge_shares;
    raise exception 'Table is directly readable';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',outsider::text,true);
  r:=public.ate_workspace_knowledge_share(other,'list',null,null,null,null,null);
  if jsonb_array_length(r->'items')<>0 then raise exception 'Other group received content'; end if;
  begin
    perform public.ate_workspace_knowledge_share(ws,'list',null,null,null,null,null);
    raise exception 'Outsider can read the workspace';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',own::text,true);
  r:=public.ate_workspace_knowledge_share(ws,'list',null,null,null,null,null);
  if jsonb_array_length(r->'items')<>2 or r::text like '%Member text%' then
    raise exception 'Owner scope wrong';
  end if;
  begin
    perform public.ate_workspace_knowledge_share(ws,'withdraw',doc,null,null,null,null);
    raise exception 'Owner withdrew someone else’s share';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',author::text,true);
  r:=public.ate_workspace_knowledge_share(ws,'withdraw',node,null,null,null,null);
  if jsonb_array_length(r->'items')<>2 or r->>'changedId' is distinct from node::text then
    raise exception 'Author withdrawal failed';
  end if;
  begin
    perform public.ate_workspace_knowledge_share(ws,'share',node,'node','member','Node','Member text');
    raise exception 'Withdrawn share could be resurrected';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',own::text,true);
  perform public.ate_revoke_workspace_member(ws,author);
  r:=public.ate_workspace_knowledge_share(ws,'list',null,null,null,null,null);
  if jsonb_array_length(r->'items')<>0 then raise exception 'Former member share remained readable'; end if;
end;
$$;
reset role;
do $$
begin
  if (select count(*) from public.ate_workspace_knowledge_shares where withdrawn and title is null and excerpt is null)<>3
    then raise exception 'Withdrawal did not clear the share text'; end if;
end;
$$;
rollback;
