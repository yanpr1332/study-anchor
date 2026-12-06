-- COL-03: a repeated text send has the same server receipt, not a second row.
begin;
create or replace function public.ate_send_workspace_text_message(
  p_workspace uuid,p_message uuid,p_body text
) returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
  v_actor uuid:=auth.uid();
  v_message public.ate_workspace_messages%rowtype;
  v_body text:=btrim(p_body);
begin
  if v_actor is null then raise insufficient_privilege; end if;
  if p_message is null or v_body is null or v_body !~ '[^[:space:]]'
    or char_length(v_body)>2000 then
    raise exception 'Invalid text message' using errcode='22023';
  end if;
  -- Match the workspace lock used for leave, revocation and attachment sends.
  perform 1 from public.ate_workspaces where id=p_workspace for update;
  if not found or not public.ate_is_member(p_workspace) then raise insufficient_privilege; end if;
  insert into public.ate_workspace_messages(id,workspace_id,author_id,body)
    values(p_message,p_workspace,v_actor,v_body)
    on conflict(id) do nothing returning * into v_message;
  if not found then
    -- A concurrent request on another workspace can race for the UUID. A new
    -- statement sees the committed row; scope and body must match exactly.
    select * into v_message from public.ate_workspace_messages
      where id=p_message and workspace_id=p_workspace and author_id=v_actor and body=v_body;
    if not found or exists(select 1 from public.ate_workspace_message_attachments
      where message_id=p_message) then raise insufficient_privilege; end if;
  end if;
  return jsonb_build_object('accountId',v_actor,'message',to_jsonb(v_message));
end;
$$;
revoke all on function public.ate_send_workspace_text_message(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.ate_send_workspace_text_message(uuid,uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
