-- COL-06 attachments are references to existing all-team files, never copied bytes or new permissions.
begin;
create unique index if not exists ate_workspace_files_id_scope
  on public.ate_workspace_files(id,workspace_id);
create table if not exists public.ate_workspace_task_attachments (
  id uuid primary key,
  workspace_id uuid not null,
  task_id uuid not null,
  file_id uuid not null,
  added_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default statement_timestamp(),
  detached boolean not null default false,
  foreign key(task_id,workspace_id) references public.ate_workspace_tasks(id,workspace_id) on delete cascade,
  foreign key(file_id,workspace_id) references public.ate_workspace_files(id,workspace_id) on delete cascade
);
create unique index if not exists ate_task_attachment_current
  on public.ate_workspace_task_attachments(task_id,file_id) where not detached;
alter table public.ate_workspace_task_attachments enable row level security;
revoke all on public.ate_workspace_task_attachments from public,anon,authenticated;

create or replace function public.ate_task_attachments(
  p_workspace uuid,p_task uuid,p_action text,p_id uuid,p_file uuid
) returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_parent public.ate_workspace_tasks%rowtype;
  v_link public.ate_workspace_task_attachments%rowtype;
  v_editable boolean;
  v_items jsonb:='[]'::jsonb;
  v_options jsonb:='[]'::jsonb;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('list','options','attach','detach','download')
    or ((p_action in ('list','options')) is distinct from (p_id is null))
    or ((p_action='attach') is distinct from (p_file is not null)) then
    raise exception 'Invalid task attachment request' using errcode='22023';
  end if;
  perform 1 from public.ate_workspaces where id=p_workspace for share;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;
  if p_action in ('attach','detach') then
    select * into v_parent from public.ate_workspace_tasks where workspace_id=p_workspace and id=p_task for update;
  else
    select * into v_parent from public.ate_workspace_tasks where workspace_id=p_workspace and id=p_task for share;
  end if;
  if not found then raise insufficient_privilege; end if;
  v_editable:=not v_parent.completed and (
    v_parent.created_by=v_actor or v_parent.assigned_to is not distinct from v_actor or
    exists(select 1 from public.ate_workspace_members where workspace_id=p_workspace and user_id=v_actor and role='owner') or
    exists(select 1 from public.ate_workspace_task_participants where workspace_id=p_workspace and task_id=p_task and user_id=v_actor)
  ) and not exists(select 1 from public.ate_workspace_task_reviews where workspace_id=p_workspace and task_id=p_task
    and state in ('submitted','approved'));
  if p_action in ('options','attach','detach') and not v_editable then raise insufficient_privilege; end if;

  if p_action='attach' then
    perform 1 from public.ate_workspace_files where id=p_file and workspace_id=p_workspace and audience='team' and not withdrawn;
    if not found then raise insufficient_privilege; end if;
    select * into v_link from public.ate_workspace_task_attachments where id=p_id;
    if found then
      if v_link.workspace_id<>p_workspace or v_link.task_id<>p_task or v_link.file_id<>p_file
        or v_link.added_by is distinct from v_actor or v_link.detached then raise insufficient_privilege; end if;
    else
      if (select count(*) from public.ate_workspace_task_attachments a join public.ate_workspace_files f
          on f.id=a.file_id and f.workspace_id=a.workspace_id
          where a.workspace_id=p_workspace and a.task_id=p_task and not a.detached and not f.withdrawn)>=10 then
        raise exception 'Task attachment limit reached' using errcode='22023';
      end if;
      insert into public.ate_workspace_task_attachments(id,workspace_id,task_id,file_id,added_by)
        values(p_id,p_workspace,p_task,p_file,v_actor);
    end if;
  elsif p_action='detach' then
    update public.ate_workspace_task_attachments set detached=true
      where id=p_id and task_id=p_task and workspace_id=p_workspace;
    if not found then raise insufficient_privilege; end if;
  elsif p_action='download' then
    select a.* into v_link from public.ate_workspace_task_attachments a join public.ate_workspace_files f
      on f.id=a.file_id and f.workspace_id=a.workspace_id and f.audience='team' and not f.withdrawn
      where a.id=p_id and a.task_id=p_task and a.workspace_id=p_workspace and not a.detached;
    if not found then raise insufficient_privilege; end if;
    return public.ate_workspace_file(p_workspace,'download',v_link.file_id,null,null,null,null,null)
      || jsonb_build_object('linkId',p_id,'taskId',p_task);
  elsif p_action='options' then
    select coalesce(jsonb_agg(jsonb_build_object('fileId',f.id,'filename',f.filename,'folder',f.folder)
      order by f.folder nulls first,f.filename,f.id),'[]'::jsonb) into v_options
      from public.ate_workspace_files f where f.workspace_id=p_workspace and f.audience='team' and not f.withdrawn
      and not exists(select 1 from public.ate_workspace_task_attachments a where a.file_id=f.id and a.task_id=p_task
        and a.workspace_id=p_workspace and not a.detached);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'fileId',f.id,'filename',f.filename,'bytes',f.byte_length,
    'sha256',f.sha256) order by a.created_at,a.id),'[]'::jsonb) into v_items
    from public.ate_workspace_task_attachments a join public.ate_workspace_files f
      on f.id=a.file_id and f.workspace_id=a.workspace_id and f.audience='team' and not f.withdrawn
    where a.workspace_id=p_workspace and a.task_id=p_task and not a.detached;
  return jsonb_build_object('accountId',v_actor,'workspaceId',p_workspace,'taskId',p_task,'editable',v_editable,
    'changedId',p_id,'items',v_items,'options',v_options);
end;
$$;
revoke all on function public.ate_task_attachments(uuid,uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.ate_task_attachments(uuid,uuid,text,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
