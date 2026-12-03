-- Messages: a chat inside one booking, between its owner and its provider.
--
-- Sending goes through the backend (send_message), so the recipient is always
-- the other party of the booking and the rules below hold for every client.
-- Clients keep read access (row level security: sender or recipient), which
-- also lets the frontend subscribe to new messages with Supabase Realtime,
-- and keep the right to set read_at on messages sent to them.
--
-- Errors are raised as plain codes that the backend maps to HTTP responses.

revoke insert on messages from anon, authenticated;

-- How long a finished booking (completed, cancelled, rejected, expired) stays
-- open for messages, counted from its last change.
create function public.chat_grace() returns interval
language sql immutable as $$ select interval '7 days' $$;

create function public.send_message(p_sender uuid, p_booking uuid, p_content text)
returns jsonb
language plpgsql
security definer set search_path = public
as $$
declare
  b bookings%rowtype;
  v_content text := btrim(coalesce(p_content, ''));
  v_recipient uuid;
  v_msg messages%rowtype;
begin
  -- Not a party and not existing look the same, so ids cannot be probed.
  select * into b from bookings
  where id = p_booking and (owner_id = p_sender or provider_id = p_sender);
  if not found then
    raise exception 'booking_not_found';
  end if;

  if b.status not in ('pending', 'confirmed', 'in_progress')
     and b.updated_at < now() - public.chat_grace() then
    raise exception 'chat_closed';
  end if;

  if v_content = '' then
    raise exception 'empty_message';
  end if;
  if length(v_content) > 2000 then
    raise exception 'message_too_long';
  end if;

  -- Flood guard: at most 20 messages per minute per sender in one booking.
  if (
    select count(*) from messages
    where booking_id = b.id and sender_id = p_sender and created_at > now() - interval '1 minute'
  ) >= 20 then
    raise exception 'too_many_messages';
  end if;

  v_recipient := case when b.owner_id = p_sender then b.provider_id else b.owner_id end;

  insert into messages (booking_id, sender_id, recipient_id, content)
  values (b.id, p_sender, v_recipient, v_content)
  returning * into v_msg;

  return jsonb_build_object(
    'id', v_msg.id,
    'booking_id', v_msg.booking_id,
    'sender_id', v_msg.sender_id,
    'recipient_id', v_msg.recipient_id,
    'content', v_msg.content,
    'created_at', v_msg.created_at,
    'read_at', v_msg.read_at
  );
end;
$$;

create index messages_booking_created_idx on messages(booking_id, created_at desc);
create index messages_unread_idx on messages(recipient_id) where read_at is null;

revoke all on function public.send_message(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.send_message(uuid, uuid, text) to service_role;
