
-- Dedicated database-backed rate limiter for the public AI assistant.
-- Raw visitor IP addresses are never stored.

create table public.ai_assistant_rate_limits (
  ip_hash text primary key
    check (ip_hash ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz not null default now(),
  request_count integer not null default 1
    check (request_count >= 1)
);

create index ai_assistant_rate_limits_window_idx
  on public.ai_assistant_rate_limits (window_started_at);

alter table public.ai_assistant_rate_limits enable row level security;

revoke all on table public.ai_assistant_rate_limits
  from public, anon, authenticated;

-- Atomic fixed-window rate limiter.
create or replace function public.consume_ai_assistant_rate_limit(
  p_ip_hash text,
  p_limit integer default 12,
  p_window_seconds integer default 60
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request_count integer;
begin
  if p_ip_hash is null
     or p_ip_hash !~ '^[a-f0-9]{64}$'
     or p_limit is null
     or p_limit < 1
     or p_limit > 100
     or p_window_seconds is null
     or p_window_seconds < 1
     or p_window_seconds > 3600 then
    raise exception 'invalid_rate_limit_input'
      using errcode = '22023';
  end if;

  insert into public.ai_assistant_rate_limits as current_limit (
    ip_hash,
    window_started_at,
    request_count
  )
  values (
    p_ip_hash,
    pg_catalog.now(),
    1
  )
  on conflict (ip_hash) do update
  set
    window_started_at = case
      when current_limit.window_started_at <=
        pg_catalog.now() -
        pg_catalog.make_interval(secs => p_window_seconds)
      then pg_catalog.now()
      else current_limit.window_started_at
    end,
    request_count = case
      when current_limit.window_started_at <=
        pg_catalog.now() -
        pg_catalog.make_interval(secs => p_window_seconds)
      then 1
      else current_limit.request_count + 1
    end
  returning request_count into v_request_count;

  -- Bounded cleanup: at most 500 expired rows per cleanup run.
  if mod(
    pg_catalog.date_part('epoch', pg_catalog.now())::bigint,
    100
  ) = 0 then
    with expired_rows as (
      select ip_hash
      from public.ai_assistant_rate_limits
      where window_started_at < pg_catalog.now() - interval '1 day'
      order by window_started_at
      limit 500
    )
    delete from public.ai_assistant_rate_limits as limits
    using expired_rows
    where limits.ip_hash = expired_rows.ip_hash;
  end if;

  return v_request_count <= p_limit;
end;
$$;

-- Only the Edge Function's service-role client can execute this RPC.
revoke all on function public.consume_ai_assistant_rate_limit(text, integer, integer)
  from public, anon, authenticated;

grant execute on function public.consume_ai_assistant_rate_limit(text, integer, integer)
  to service_role;
