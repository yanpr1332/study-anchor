-- COL-08: voluntary free slots, never imported from a member's private calendar.
begin;
create table if not exists public.ate_workspace_availability (
  id uuid primary key,
  workspace_id uuid not null references public.ate_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  starts_at timestamptz,
  ends_at timestamptz,
  withdrawn boolean not null default false,
  check((withdrawn and starts_at is null and ends_at is null)
    or (not withdrawn and starts_at is not null and ends_at is not null
      and isfinite(starts_at) and isfinite(ends_at)
      and ends_at>starts_at and ends_at<=starts_at+interval '8 hours'))
);
create index if not exists ate_availability_by_workspace
  on public.ate_workspace_availability(workspace_id,starts_at,id) where not withdrawn;
create index if not exists ate_availability_by_member
  on public.ate_workspace_availability(workspace_id,user_id) where not withdrawn;
alter table public.ate_workspace_availability enable row level security;
drop policy if exists ate_availability_read on public.ate_workspace_availability;
create policy ate_availability_read on public.ate_workspace_availability for select to authenticated using (
  not withdrawn and ends_at>statement_timestamp()
  and public.ate_is_member(workspace_id)
  and public.ate_assignee_is_member(workspace_id,user_id)
);
revoke all on public.ate_workspace_availability from public,anon,authenticated;
grant select on public.ate_workspace_availability to authenticated;

-- Preserve a minimal tombstone so replay or rejoining cannot disclose the
-- withdrawn interval again. The interval itself is cleared.
create or replace function public.ate_clear_revoked_availability()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.ate_workspace_availability set withdrawn=true,starts_at=null,ends_at=null
    where workspace_id=old.workspace_id and user_id=old.user_id and not withdrawn;
  return old;
end;
$$;
drop trigger if exists ate_members_clear_availability on public.ate_workspace_members;
create trigger ate_members_clear_availability after delete on public.ate_workspace_members
  for each row execute function public.ate_clear_revoked_availability();

create or replace function public.ate_team_availability_window(
  p_workspace uuid,p_from timestamptz,p_until timestamptz,p_action text,p_id uuid,
  p_start timestamptz,p_end timestamptz
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_slot public.ate_workspace_availability%rowtype;
  v_slots jsonb;
  v_now timestamptz := statement_timestamp();
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_from is null or p_until is null or not isfinite(p_from) or not isfinite(p_until)
     or p_until-p_from not between interval '6 days' and interval '8 days'
     or p_action is null or p_action not in ('list','share','withdraw') then
    raise exception 'Invalid availability window' using errcode='22023';
  end if;
  if p_action='list' then
    perform 1 from public.ate_workspaces where id=p_workspace for share;
  else
    perform 1 from public.ate_workspaces where id=p_workspace for update;
  end if;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;

  if p_action='share' then
    if p_id is null or p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
       or p_start<p_from or p_end>p_until or p_end<=p_start or p_end>p_start+interval '8 hours' then
      raise exception 'Invalid availability slot' using errcode='22023';
    end if;
    select * into v_slot from public.ate_workspace_availability where id=p_id;
    if found then
      if v_slot.workspace_id<>p_workspace or v_slot.user_id<>v_actor or v_slot.withdrawn
         or v_slot.starts_at<>p_start or v_slot.ends_at<>p_end then raise insufficient_privilege; end if;
    else
      if p_start<v_now or p_start>v_now+interval '180 days' or
        (select count(*) from public.ate_workspace_availability where workspace_id=p_workspace
          and user_id=v_actor and not withdrawn and ends_at>v_now)>=20 then
        raise exception 'Availability exceeds time or count limit' using errcode='22023';
      end if;
      insert into public.ate_workspace_availability(id,workspace_id,user_id,starts_at,ends_at)
        values(p_id,p_workspace,v_actor,p_start,p_end);
    end if;
  elsif p_action='withdraw' then
    if p_id is null or p_start is not null or p_end is not null then
      raise exception 'Invalid withdrawal' using errcode='22023';
    end if;
    update public.ate_workspace_availability set withdrawn=true,starts_at=null,ends_at=null
      where id=p_id and workspace_id=p_workspace and user_id=v_actor;
    if not found then raise insufficient_privilege; end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'userId',a.user_id,
    'startsAt',a.starts_at,'endsAt',a.ends_at) order by a.starts_at,a.id),'[]'::jsonb)
    into v_slots from public.ate_workspace_availability a where a.workspace_id=p_workspace
      and not a.withdrawn and a.ends_at>v_now and a.starts_at<p_until and a.ends_at>p_from
      and public.ate_assignee_is_member(p_workspace,a.user_id);
  return jsonb_build_object('workspaceId',p_workspace,'accountId',v_actor,'from',p_from,
    'until',p_until,'changedId',case when p_action='list' then null else p_id end,'items',v_slots);
end;
$$;
revoke all on function public.ate_clear_revoked_availability(),
  public.ate_team_availability_window(uuid,timestamptz,timestamptz,text,uuid,timestamptz,timestamptz)
  from public,anon,authenticated;
grant execute on function public.ate_team_availability_window(uuid,timestamptz,timestamptz,text,uuid,timestamptz,timestamptz)
  to authenticated;
notify pgrst,'reload schema';
commit;
