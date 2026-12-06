-- COL-03 atomic chat send with a reference to an already shared same-team file.
begin;
create unique index if not exists ate_workspace_messages_id_scope
  on public.ate_workspace_messages(id,workspace_id);
create unique index if not exists ate_workspace_files_id_scope
  on public.ate_workspace_files(id,workspace_id);
create table if not exists public.ate_workspace_message_attachments (
  message_id uuid primary key,
  workspace_id uuid not null,
  file_id uuid not null,
  foreign key(message_id,workspace_id) references public.ate_workspace_messages(id,workspace_id) on delete cascade,
  foreign key(file_id,workspace_id) references public.ate_workspace_files(id,workspace_id) on delete cascade
);
alter table public.ate_workspace_message_attachments enable row level security;
revoke all on public.ate_workspace_message_attachments from public,anon,authenticated;

create or replace function public.ate_send_workspace_file_message(
  p_workspace uuid,p_message uuid,p_body text,p_file uuid
) returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_message public.ate_workspace_messages%rowtype;
  v_body text:=btrim(p_body);
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_message is null or p_file is null or v_body is null or v_body !~ '[^[:space:]]'
    or char_length(v_body)>2000 then raise exception 'Invalid attachment message' using errcode='22023'; end if;
  -- This is in the same lock order as file revocation and workspace membership changes.
  perform 1 from public.ate_workspaces where id=p_workspace for update;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;
  select * into v_message from public.ate_workspace_messages where id=p_message;
  if found then
    if v_message.workspace_id<>p_workspace or v_message.author_id<>v_actor or v_message.body<>v_body
      or not exists(select 1 from public.ate_workspace_message_attachments where workspace_id=p_workspace
        and message_id=p_message and file_id=p_file) then raise insufficient_privilege; end if;
  else
    perform 1 from public.ate_workspace_files where workspace_id=p_workspace and id=p_file
      and audience='team' and not withdrawn;
    if not found then raise insufficient_privilege; end if;
    -- The normal text history and realtime triggers run for this same commit.
    insert into public.ate_workspace_messages(id,workspace_id,author_id,body)
      values(p_message,p_workspace,v_actor,v_body) returning * into v_message;
    insert into public.ate_workspace_message_attachments(message_id,workspace_id,file_id)
      values(p_message,p_workspace,p_file);
  end if;
  return jsonb_build_object('accountId',v_actor,'fileId',p_file,'message',to_jsonb(v_message));
end;
$$;

create or replace function public.ate_workspace_message_files(
  p_workspace uuid,p_messages uuid[],p_download uuid
) returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_items jsonb;
  v_file uuid;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if (p_messages is null)=(p_download is null) then
    raise exception 'List or download, not both' using errcode='22023';
  end if;
  if p_messages is not null and (cardinality(p_messages) not between 1 and 100
    or exists(select 1 from unnest(p_messages) as x(id) where id is null)) then
    raise exception 'Invalid message list' using errcode='22023'; end if;
  perform 1 from public.ate_workspaces where id=p_workspace for share;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;
  if p_download is not null then
    select a.file_id into v_file from public.ate_workspace_message_attachments a
      join public.ate_workspace_files f on f.workspace_id=a.workspace_id and f.id=a.file_id
        and f.audience='team' and not f.withdrawn
      where a.workspace_id=p_workspace and a.message_id=p_download;
    if not found then raise insufficient_privilege; end if;
    return public.ate_workspace_file(p_workspace,'download',v_file,null,null,null,null,null)
      || jsonb_build_object('messageId',p_download);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('messageId',a.message_id,'fileId',f.id,'filename',f.filename,
    'bytes',f.byte_length,'sha256',f.sha256)),'[]'::jsonb) into v_items
    from public.ate_workspace_message_attachments a join public.ate_workspace_files f
      on f.workspace_id=a.workspace_id and f.id=a.file_id and f.audience='team' and not f.withdrawn
    where a.workspace_id=p_workspace and a.message_id=any(p_messages);
  return jsonb_build_object('workspaceId',p_workspace,'accountId',v_actor,'items',v_items);
end;
$$;
revoke all on function public.ate_send_workspace_file_message(uuid,uuid,text,uuid),
  public.ate_workspace_message_files(uuid,uuid[],uuid) from public,anon,authenticated;
grant execute on function public.ate_send_workspace_file_message(uuid,uuid,text,uuid),
  public.ate_workspace_message_files(uuid,uuid[],uuid) to authenticated;
notify pgrst,'reload schema';
commit;
