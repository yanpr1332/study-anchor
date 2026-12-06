-- Optional COL-06 task discussion. Review in a disposable project before manual deployment.
begin;
create unique index if not exists ate_workspace_tasks_identity
  on public.ate_workspace_tasks(id,workspace_id);

create table if not exists public.ate_workspace_task_comments (
  id uuid primary key,
  task_id uuid not null,
  workspace_id uuid not null,
  author_id uuid not null references auth.users(id),
  body text not null check (char_length(body) between 1 and 2000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  foreign key (task_id,workspace_id) references public.ate_workspace_tasks(id,workspace_id) on delete cascade
);
create index if not exists ate_task_comments_page
  on public.ate_workspace_task_comments(workspace_id,task_id,created_at desc,id desc);
alter table public.ate_workspace_task_comments enable row level security;
drop policy if exists ate_task_comments_read on public.ate_workspace_task_comments;
create policy ate_task_comments_read on public.ate_workspace_task_comments for select to authenticated
  using (public.ate_is_member(workspace_id));
revoke all on public.ate_workspace_task_comments from public,anon,authenticated;
grant select on public.ate_workspace_task_comments to authenticated;

-- The workspace share lock serializes with owner revocation (which locks the
-- workspace before modifying memberships). Repeat of the same operation ID
-- returns the same comment, but cannot amend content or impersonate its author.
create or replace function public.ate_add_task_comment(
  p_workspace uuid,p_task uuid,p_comment uuid,p_body text
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_body text := btrim(p_body);
  v_result public.ate_workspace_task_comments%rowtype;
begin
  if v_actor is null then raise insufficient_privilege; end if;
  perform 1 from public.ate_workspaces where id=p_workspace for share;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;
  if not exists(select 1 from public.ate_workspace_tasks where id=p_task and workspace_id=p_workspace) then
    raise insufficient_privilege;
  end if;
  if p_comment is null or v_body is null or char_length(v_body) not between 1 and 2000
     or v_body !~ '[^[:space:]]' then
    raise exception 'Invalid task comment' using errcode='22023';
  end if;
  insert into public.ate_workspace_task_comments(id,task_id,workspace_id,author_id,body)
    values(p_comment,p_task,p_workspace,v_actor,v_body)
    on conflict(id) do nothing returning * into v_result;
  if not found then
    select * into v_result from public.ate_workspace_task_comments
      where id=p_comment and task_id=p_task and workspace_id=p_workspace and author_id=v_actor and body=v_body;
    if not found then raise insufficient_privilege; end if;
  end if;
  return to_jsonb(v_result);
end;
$$;
revoke all on function public.ate_add_task_comment(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.ate_add_task_comment(uuid,uuid,uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
