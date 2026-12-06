-- COL-04 bounded team library: atomic metadata and binary content, no public links.
begin;
create table if not exists public.ate_workspace_files (
  id uuid primary key,
  workspace_id uuid not null references public.ate_workspaces(id) on delete cascade,
  uploader_id uuid references auth.users(id) on delete set null,
  audience text not null check(audience in ('team','owner')),
  folder text,
  filename text,
  content bytea,
  byte_length integer,
  sha256 text,
  created_at timestamptz not null default statement_timestamp(),
  withdrawn boolean not null default false,
  check ((withdrawn and folder is null and filename is null and content is null and byte_length is null and sha256 is null)
    or (not withdrawn and filename is not null and char_length(filename) between 1 and 120
      and content is not null and byte_length is not null and byte_length between 1 and 2097152
      and byte_length=octet_length(content) and sha256 is not null and sha256 ~ '^[0-9a-f]{64}$'))
);
create index if not exists ate_workspace_files_index
  on public.ate_workspace_files(workspace_id,folder,filename,id) where not withdrawn;
alter table public.ate_workspace_files enable row level security;
revoke all on public.ate_workspace_files from public,anon,authenticated;

create or replace function public.ate_workspace_file(
  p_workspace uuid,p_action text,p_id uuid,p_audience text,p_folder text,p_filename text,p_contents text,p_digest text
) returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_role text;
  v_file public.ate_workspace_files%rowtype;
  v_bytes bytea;
  v_digest text;
  v_json jsonb;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('list','upload','download','withdraw')
    or (p_id is null) is distinct from (p_action='list') then
    raise exception 'Invalid workspace file operation' using errcode='22023';
  end if;
  if p_action in ('list','download') then
    perform 1 from public.ate_workspaces where id=p_workspace for share;
  else
    perform 1 from public.ate_workspaces where id=p_workspace for update;
  end if;
  if not found then raise insufficient_privilege; end if;
  select role into v_role from public.ate_workspace_members where workspace_id=p_workspace and user_id=v_actor;
  if not found then raise insufficient_privilege; end if;
  if p_action<>'upload' and (p_audience is not null or p_folder is not null or p_filename is not null
    or p_contents is not null or p_digest is not null) then
    raise exception 'Unexpected workspace file fields' using errcode='22023';
  end if;

  if p_action='upload' then
    if p_audience is null or p_audience not in ('team','owner')
      or (p_folder is not null and (char_length(p_folder) not between 1 and 60 or btrim(p_folder)<>p_folder
        or p_folder in ('.','..') or p_folder ~ '[[:cntrl:]/\\]'))
      or p_filename is null or char_length(p_filename) not between 1 and 120
      or btrim(p_filename)<>p_filename or p_filename ~ '[[:cntrl:]/\\:*?"<>|]'
      or p_filename !~* '\.(pdf|txt|md|webp|png|jpe?g|docx|pptx|xlsx)$'
      or p_contents is null or length(p_contents) not between 4 and 2796204
      or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then
      raise exception 'Invalid workspace file metadata' using errcode='22023';
    end if;
    v_bytes:=decode(p_contents,'base64');
    if octet_length(v_bytes) not between 1 and 2097152 then raise exception 'File is too large or empty' using errcode='22023'; end if;
    v_digest:=encode(pg_catalog.sha256(v_bytes),'hex');
    if v_digest<>p_digest then raise exception 'Workspace file digest mismatch' using errcode='22023'; end if;
    select * into v_file from public.ate_workspace_files where id=p_id;
    if found then
      if v_file.workspace_id<>p_workspace or v_file.uploader_id is distinct from v_actor or v_file.withdrawn
        or v_file.filename<>p_filename or v_file.folder is distinct from p_folder
        or v_file.audience<>p_audience or v_file.sha256<>v_digest then raise insufficient_privilege; end if;
    else
      if exists(select 1 from public.ate_workspace_files where workspace_id=p_workspace and not withdrawn
                having count(*)>=50 or coalesce(sum(byte_length),0)+octet_length(v_bytes)>33554432) then
        raise exception 'Workspace file capacity reached' using errcode='PT409';
      end if;
      insert into public.ate_workspace_files(id,workspace_id,uploader_id,audience,folder,filename,content,byte_length,sha256)
        values(p_id,p_workspace,v_actor,p_audience,p_folder,p_filename,v_bytes,octet_length(v_bytes),v_digest);
    end if;
  elsif p_action='download' then
    select * into v_file from public.ate_workspace_files
      where id=p_id and workspace_id=p_workspace and not withdrawn
        and (audience='team' or uploader_id=v_actor or v_role='owner');
    if not found then raise insufficient_privilege; end if;
    return jsonb_build_object('workspaceId',p_workspace,'accountId',v_actor,'id',p_id,
      'filename',v_file.filename,'bytes',v_file.byte_length,'sha256',v_file.sha256,
      'base64',replace(encode(v_file.content,'base64'),chr(10),''));
  elsif p_action='withdraw' then
    update public.ate_workspace_files set withdrawn=true,folder=null,filename=null,content=null,byte_length=null,sha256=null
      where id=p_id and workspace_id=p_workspace and (uploader_id=v_actor or v_role='owner');
    if not found then raise insufficient_privilege; end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'uploaderId',f.uploader_id,'folder',f.folder,
    'audience',f.audience,'filename',f.filename,'bytes',f.byte_length,'sha256',f.sha256,'mayWithdraw',
    coalesce(f.uploader_id=v_actor,false) or v_role='owner','createdAt',f.created_at)
    order by f.folder nulls first,f.filename,f.id),'[]'::jsonb) into v_json
    from public.ate_workspace_files f where f.workspace_id=p_workspace and not f.withdrawn
    and (f.audience='team' or f.uploader_id=v_actor or v_role='owner');
  return jsonb_build_object('workspaceId',p_workspace,'accountId',v_actor,'changedId',p_id,'items',v_json);
end;
$$;
revoke all on function public.ate_workspace_file(uuid,text,uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.ate_workspace_file(uuid,text,uuid,text,text,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
