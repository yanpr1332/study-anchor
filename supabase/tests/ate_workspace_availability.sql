-- Transactional smoke test; only for a disposable DB with synthetic accounts.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000041'),('10000000-0000-4000-8000-000000000042'),
 ('10000000-0000-4000-8000-000000000043');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000041','Test group','10000000-0000-4000-8000-000000000041');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000041','10000000-0000-4000-8000-000000000041','owner','Owner'),
 ('20000000-0000-4000-8000-000000000041','10000000-0000-4000-8000-000000000042','member','Member');
set local role authenticated;
do $$
declare
  owner_id constant uuid := '10000000-0000-4000-8000-000000000041';
  member_id constant uuid := '10000000-0000-4000-8000-000000000042';
  outsider_id constant uuid := '10000000-0000-4000-8000-000000000043';
  ws constant uuid := '20000000-0000-4000-8000-000000000041';
  slot constant uuid := '40000000-0000-4000-8000-000000000041';
  slot2 constant uuid := '40000000-0000-4000-8000-000000000042';
  entry_start constant timestamptz := date_trunc('hour',statement_timestamp())+interval '1 day';
  entry_end constant timestamptz := entry_start+interval '1 hour';
  window_start constant timestamptz := entry_start-interval '1 day';
  window_end constant timestamptz := window_start+interval '7 days';
  r jsonb;
begin
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  r:=public.ate_team_availability_window(ws,window_start,window_end,'share',slot,entry_start,entry_end);
  if r#>>'{items,0,userId}'<>member_id::text or r->>'changedId'<>slot::text
      or r is distinct from public.ate_team_availability_window(ws,window_start,window_end,'share',slot,entry_start,entry_end)
    then raise exception 'Incorrect owner or duplicate sharing'; end if;

  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  if exists(select 1 from public.ate_workspace_availability where id=slot) then raise exception 'Outsider sees a slot'; end if;
  begin
    perform public.ate_team_availability_window(ws,window_start,window_end,'list',null,null,null);
    raise exception 'Outsider can list availability';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if not exists(select 1 from public.ate_workspace_availability where id=slot)
    then raise exception 'Teammate cannot see the explicitly shared slot'; end if;
  begin
    perform public.ate_team_availability_window(ws,window_start,window_end,'withdraw',slot,null,null);
    raise exception 'Group owner withdrew someone else’s slot';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',member_id::text,true);
  r:=public.ate_team_availability_window(ws,window_start,window_end,'withdraw',slot,null,null);
  if jsonb_array_length(r->'items')<>0 or r->>'changedId'<>slot::text then raise exception 'Withdrawal failed'; end if;
  begin
    perform public.ate_team_availability_window(ws,window_start,window_end,'share',slot,entry_start,entry_end);
    raise exception 'Replay resurrected a withdrawn slot';
  exception when insufficient_privilege then null; end;
  perform public.ate_team_availability_window(ws,window_start,window_end,'share',slot2,entry_start,entry_end);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.ate_revoke_workspace_member(ws,member_id);
  if exists(select 1 from public.ate_workspace_availability where id=slot2)
    then raise exception 'Revoked teammate’s interval still visible'; end if;
end;
$$;
reset role;
do $$
begin
  if (select count(*) from public.ate_workspace_availability where withdrawn and starts_at is null and ends_at is null)<>2
    then raise exception 'Withdrawal or membership removal retained interval timestamps'; end if;
end;
$$;
rollback;
