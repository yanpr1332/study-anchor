-- Disposable accounts; roll back all rows. Apply the current migration chain first.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000301'),
 ('10000000-0000-4000-8000-000000000302'),
 ('10000000-0000-4000-8000-000000000303');
insert into public.ate_workspaces(id,name,created_by) values
 ('20000000-0000-4000-8000-000000000301','Leave A','10000000-0000-4000-8000-000000000301'),
 ('20000000-0000-4000-8000-000000000302','Keep B','10000000-0000-4000-8000-000000000303');
insert into public.ate_workspace_members(workspace_id,user_id,role,display_name) values
 ('20000000-0000-4000-8000-000000000301','10000000-0000-4000-8000-000000000301','owner','Owner'),
 ('20000000-0000-4000-8000-000000000301','10000000-0000-4000-8000-000000000302','member','Departing'),
 ('20000000-0000-4000-8000-000000000301','10000000-0000-4000-8000-000000000303','member','Remaining'),
 ('20000000-0000-4000-8000-000000000302','10000000-0000-4000-8000-000000000303','owner','Other owner'),
 ('20000000-0000-4000-8000-000000000302','10000000-0000-4000-8000-000000000302','member','Still in B');
insert into public.ate_workspace_tasks(id,workspace_id,created_by,title,assigned_to) values
 ('30000000-0000-4000-8000-000000000301','20000000-0000-4000-8000-000000000301',
  '10000000-0000-4000-8000-000000000301','Stay assigned to other member','10000000-0000-4000-8000-000000000303'),
 ('30000000-0000-4000-8000-000000000302','20000000-0000-4000-8000-000000000301',
  '10000000-0000-4000-8000-000000000301','Detach former lead','10000000-0000-4000-8000-000000000302'),
 ('30000000-0000-4000-8000-000000000303','20000000-0000-4000-8000-000000000302',
  '10000000-0000-4000-8000-000000000303','Unaffected membership','10000000-0000-4000-8000-000000000302');
insert into public.ate_workspace_task_participants(task_id,workspace_id,user_id)
 values ('30000000-0000-4000-8000-000000000301','20000000-0000-4000-8000-000000000301',
  '10000000-0000-4000-8000-000000000302');
insert into public.ate_workspace_availability(id,workspace_id,user_id,starts_at,ends_at) values
 ('40000000-0000-4000-8000-000000000301','20000000-0000-4000-8000-000000000301',
  '10000000-0000-4000-8000-000000000302',now()+interval '1 hour',now()+interval '2 hours');
insert into public.ate_workspace_knowledge_shares(id,workspace_id,author_id,source_kind,audience,title,excerpt)
 values ('40000000-0000-4000-8000-000000000302','20000000-0000-4000-8000-000000000301',
  '10000000-0000-4000-8000-000000000302','document','all','Title','Personal excerpt');
insert into public.ate_workspace_knowledge_collections(id,workspace_id,author_id,audience,title,entries)
 values ('40000000-0000-4000-8000-000000000303','20000000-0000-4000-8000-000000000301',
  '10000000-0000-4000-8000-000000000302','all','Personal collection','[]');

set local role anon;
do $$ begin
 begin
   perform public.ate_leave_workspace('20000000-0000-4000-8000-000000000301');
   raise exception 'Anonymous leave succeeded';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
do $$
declare
 own constant uuid:='10000000-0000-4000-8000-000000000301';
 outgoing constant uuid:='10000000-0000-4000-8000-000000000302';
 remaining constant uuid:='10000000-0000-4000-8000-000000000303';
 ws constant uuid:='20000000-0000-4000-8000-000000000301';
 other constant uuid:='20000000-0000-4000-8000-000000000302';
 participant_task constant uuid:='30000000-0000-4000-8000-000000000301';
 ordinary_task constant uuid:='30000000-0000-4000-8000-000000000302';
 other_task constant uuid:='30000000-0000-4000-8000-000000000303';
 fileid constant uuid:='50000000-0000-4000-8000-000000000301';
 digest constant text:=encode(pg_catalog.sha256(decode('AAEC/4A=','base64')),'hex');
 old_invite text; new_invite text; review_task uuid; revoke_task uuid;
begin
 perform set_config('request.jwt.claim.sub',own::text,true);
 begin
   perform public.ate_leave_workspace(ws);
   raise exception 'Owner left workspace';
 exception when insufficient_privilege then null; end;
 if public.ate_leave_workspace(other) is distinct from false
   or public.ate_leave_workspace('20000000-0000-4000-8000-000000000399') is distinct from false
   then raise exception 'Outsider or unknown workspace response'; end if;
 old_invite:=public.ate_create_invite(ws);
 review_task:=public.ate_create_review_task(ws,'Review after leave',null,outgoing);
 perform set_config('request.jwt.claim.sub',outgoing::text,true);
 insert into public.ate_workspace_messages(workspace_id,author_id,body) values(ws,outgoing,'Team history');
 perform public.ate_workspace_file(ws,'upload',fileid,'team',null,'TeamData.pdf','AAEC/4A=',digest);
 begin
   update public.ate_workspace_tasks set assigned_to=null where id=review_task;
   raise exception 'Current assignee bypassed review guard';
 exception when insufficient_privilege then null; end;
 perform public.ate_transition_task_review(ws,review_task,'submit',0,'Submitted before departure');
 if public.ate_leave_workspace(ws) is distinct from true or
    public.ate_leave_workspace(ws) is distinct from false
   then raise exception 'Exit or idempotent retry failed'; end if;
 if exists(select 1 from public.ate_workspaces where id=ws)
    or exists(select 1 from public.ate_workspace_messages where workspace_id=ws)
    or exists(select 1 from public.ate_workspace_tasks where workspace_id=ws)
    or not exists(select 1 from public.ate_workspace_tasks where id=other_task and assigned_to=outgoing)
   then raise exception 'RLS or other workspace isolation failed'; end if;
 begin
   perform public.ate_workspace_file(ws,'download',fileid,null,null,null,null,null);
   raise exception 'Former member downloaded a team file';
 exception when insufficient_privilege then null; end;
 begin
   perform public.ate_join_workspace(old_invite,'Rejoined');
   raise exception using errcode='P0004',message='Stale invite rejoined';
 exception when raise_exception then
   if sqlerrm<>'Invitation expired or invalid' then raise; end if;
 end;

 perform set_config('request.jwt.claim.sub',own::text,true);
 if not exists(select 1 from public.ate_workspace_messages where workspace_id=ws and body='Team history')
    or not exists(select 1 from public.ate_workspace_tasks where id=ordinary_task and assigned_to is null)
    or not exists(select 1 from public.ate_workspace_tasks where id=participant_task and assigned_to=remaining)
    or not exists(select 1 from public.ate_workspace_tasks where id=review_task and assigned_to is null and not completed)
    or exists(select 1 from public.ate_workspace_task_participants where workspace_id=ws and user_id=outgoing)
   then raise exception 'Team history or task cleanup incorrect'; end if;
 if public.ate_workspace_file(ws,'download',fileid,null,null,null,null,null)->>'base64' is distinct from 'AAEC/4A='
   then raise exception 'Team-owned file disappeared'; end if;
 if not exists(select 1 from public.ate_workspace_task_review_events
    where task_id=review_task and action='submit' and actor_id=outgoing)
   then raise exception 'Lost review history'; end if;
 perform public.ate_transition_task_review(ws,review_task,'return',1,'Please reassign');
 begin
   update public.ate_workspace_tasks set assigned_to=outgoing where id=ordinary_task;
   raise exception 'Former member was reassigned';
 exception when insufficient_privilege or foreign_key_violation then null; end;
 revoke_task:=public.ate_create_review_task(ws,'Owner revocation still unassigns',null,remaining);
 perform public.ate_revoke_workspace_member(ws,remaining);
 if not exists(select 1 from public.ate_workspace_tasks where id=revoke_task and assigned_to is null)
   then raise exception 'Owner revocation no longer unassigns reviewed work'; end if;
 new_invite:=public.ate_create_invite(ws);
 perform set_config('request.jwt.claim.sub',outgoing::text,true);
 if public.ate_join_workspace(new_invite,'Returned') is distinct from ws
   then raise exception 'New invitation failed'; end if;
end;
$$;
reset role;

do $$ begin
 if not exists(select 1 from public.ate_workspace_availability
   where id='40000000-0000-4000-8000-000000000301' and withdrawn and starts_at is null and ends_at is null)
 or not exists(select 1 from public.ate_workspace_knowledge_shares
   where id='40000000-0000-4000-8000-000000000302' and withdrawn and title is null and excerpt is null)
 or not exists(select 1 from public.ate_workspace_knowledge_collections
   where id='40000000-0000-4000-8000-000000000303' and withdrawn and title is null and entries is null)
 then raise exception 'Personal material survived departure/rejoin'; end if;
end $$;
rollback;
