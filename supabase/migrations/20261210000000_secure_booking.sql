create table if not exists public.booking_settings (
  id boolean primary key default true check (id),
  timezone text not null default 'America/Sao_Paulo'
    check (timezone = 'America/Sao_Paulo'),
  slot_interval_minutes integer not null default 15
    check (slot_interval_minutes between 5 and 120),
  buffer_minutes integer not null default 0
    check (buffer_minutes between 0 and 120),
  min_notice_minutes integer not null default 120
    check (min_notice_minutes between 0 and 10080),
  days_ahead integer not null default 60
    check (days_ahead between 1 and 365),
  bookings_enabled boolean not null default false,
  google_calendar_id text not null default 'primary'
    check (char_length(google_calendar_id) between 1 and 255),
  updated_at timestamptz not null default now()
);

insert into public.booking_settings (id)
values (true)
on conflict (id) do nothing;

create table if not exists public.booking_services (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 100),
  description text not null default '' check (char_length(description) <= 500),
  duration_minutes integer not null check (duration_minutes between 5 and 480),
  price_min numeric(10, 2) not null default 0 check (price_min between 0 and 100000),
  price_max numeric(10, 2) not null default 0 check (price_max between price_min and 100000),
  is_active boolean not null default false,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.booking_services
  add column if not exists price_min numeric(10, 2) not null default 0;
alter table public.booking_services
  add column if not exists price_max numeric(10, 2) not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.booking_services'::regclass
      and conname = 'booking_services_price_min_check'
  ) then
    alter table public.booking_services
      add constraint booking_services_price_min_check
      check (price_min between 0 and 100000);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.booking_services'::regclass
      and conname = 'booking_services_price_max_check'
  ) then
    alter table public.booking_services
      add constraint booking_services_price_max_check
      check (price_max between price_min and 100000);
  end if;
end;
$$;

insert into public.booking_services (
  name, description, duration_minutes, price_min, price_max,
  is_active, display_order
)
select
  service.name,
  '',
  service.duration_minutes,
  service.price_min,
  service.price_max,
  true,
  service.display_order
from (
  values
    ('Corte tradicional', 20, 40.00::numeric, 40.00::numeric, 1),
    ('Corte em camadas', 30, 60.00::numeric, 60.00::numeric, 2),
    ('Escova', 60, 60.00::numeric, 60.00::numeric, 3),
    ('Hidratação', 120, 80.00::numeric, 100.00::numeric, 4),
    ('Progressiva', 120, 100.00::numeric, 300.00::numeric, 5),
    ('Coloração (tinta)', 150, 80.00::numeric, 200.00::numeric, 6),
    ('Babyliss', 60, 100.00::numeric, 100.00::numeric, 7),
    ('Botox capilar', 120, 80.00::numeric, 200.00::numeric, 8),
    ('Reconstrução de fios', 150, 100.00::numeric, 200.00::numeric, 9),
    ('Luzes', 360, 300.00::numeric, 800.00::numeric, 10),
    ('Hidratação + Reconstrução', 150, 150.00::numeric, 250.00::numeric, 11),
    ('Corte + Escova', 90, 90.00::numeric, 90.00::numeric, 12),
    ('Hidratação a laser', 120, 120.00::numeric, 120.00::numeric, 13)
) as service(name, duration_minutes, price_min, price_max, display_order)
where not exists (
  select 1
  from public.booking_services as existing_service
  where lower(existing_service.name) = lower(service.name)
);

update public.booking_services as existing_service
set price_min = service.price_min,
    price_max = service.price_max
from (
  values
    ('Corte tradicional', 40.00::numeric, 40.00::numeric),
    ('Corte em camadas', 60.00::numeric, 60.00::numeric),
    ('Escova', 60.00::numeric, 60.00::numeric),
    ('Hidratação', 80.00::numeric, 100.00::numeric),
    ('Progressiva', 100.00::numeric, 300.00::numeric),
    ('Coloração (tinta)', 80.00::numeric, 200.00::numeric),
    ('Babyliss', 100.00::numeric, 100.00::numeric),
    ('Botox capilar', 80.00::numeric, 200.00::numeric),
    ('Reconstrução de fios', 100.00::numeric, 200.00::numeric),
    ('Luzes', 300.00::numeric, 800.00::numeric),
    ('Hidratação + Reconstrução', 150.00::numeric, 250.00::numeric),
    ('Corte + Escova', 90.00::numeric, 90.00::numeric),
    ('Hidratação a laser', 120.00::numeric, 120.00::numeric)
) as service(name, price_min, price_max)
where lower(existing_service.name) = lower(service.name)
  and existing_service.price_min = 0
  and existing_service.price_max = 0;

update public.booking_services
set is_active = false
where price_min <= 0 or price_max < price_min;

create table if not exists public.booking_working_hours (
  weekday smallint primary key check (weekday between 1 and 7),
  is_open boolean not null default false,
  opens_at time,
  closes_at time,
  break_starts_at time,
  break_ends_at time,
  check (
    (not is_open and opens_at is null and closes_at is null
      and break_starts_at is null and break_ends_at is null)
    or
    (is_open and opens_at is not null and closes_at is not null
      and opens_at < closes_at
      and (
        (break_starts_at is null and break_ends_at is null)
        or (
          break_starts_at is not null
          and break_ends_at is not null
          and opens_at < break_starts_at
          and break_starts_at < break_ends_at
          and break_ends_at < closes_at
        )
      ))
  )
);

insert into public.booking_working_hours (weekday)
select day_number::smallint
from generate_series(1, 7) as day_number
on conflict (weekday) do nothing;

create table if not exists public.booking_appointments (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.booking_services (id) on delete restrict,
  service_name text not null,
  duration_minutes integer not null check (duration_minutes between 5 and 480),
  customer_name text not null check (char_length(trim(customer_name)) between 2 and 100),
  phone_e164 text not null
    check (phone_e164 ~ '^\+55[1-9][0-9](9[0-9]{8}|[2-5][0-9]{7})$'),
  appointment_date date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'cancelled', 'failed', 'expired')),
  google_event_id text,
  phone_lock_until timestamptz not null,
  hold_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists booking_appointments_active_range_idx
  on public.booking_appointments (starts_at, ends_at)
  where status in ('pending', 'confirmed');
create index if not exists booking_appointments_phone_date_idx
  on public.booking_appointments (phone_e164, appointment_date desc)
  where status in ('pending', 'confirmed');
create index if not exists booking_appointments_admin_list_idx
  on public.booking_appointments (starts_at desc);

create table if not exists public.booking_phone_locks (
  phone_e164 text primary key
    check (phone_e164 ~ '^\+55[1-9][0-9](9[0-9]{8}|[2-5][0-9]{7})$'),
  appointment_id uuid not null unique
    references public.booking_appointments (id) on delete cascade,
  expires_at timestamptz not null
);

create index if not exists booking_phone_locks_expiration_idx
  on public.booking_phone_locks (expires_at);

create table if not exists private.booking_calendar_secrets (
  id boolean primary key default true check (id),
  google_email text not null,
  refresh_token_ciphertext text not null,
  refresh_token_iv text not null,
  refresh_token_tag text not null,
  updated_at timestamptz not null default now()
);

create table if not exists private.booking_oauth_attempts (
  state text primary key,
  capability text not null,
  expires_at timestamptz not null
);

create table if not exists private.booking_rate_limits (
  rate_key text primary key,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count > 0),
  updated_at timestamptz not null default now()
);

create index if not exists booking_rate_limits_updated_at_idx
  on private.booking_rate_limits (updated_at);

alter table public.booking_settings enable row level security;
alter table public.booking_services enable row level security;
alter table public.booking_working_hours enable row level security;
alter table public.booking_appointments enable row level security;
alter table public.booking_phone_locks enable row level security;

revoke all on public.booking_settings, public.booking_services,
  public.booking_working_hours, public.booking_appointments,
  public.booking_phone_locks from anon, authenticated;
grant select, insert, update, delete on public.booking_settings,
  public.booking_services, public.booking_working_hours to authenticated;
grant select on public.booking_appointments to authenticated;

drop policy if exists "MFA administrators manage booking settings"
  on public.booking_settings;
create policy "MFA administrators manage booking settings"
  on public.booking_settings for all to authenticated
  using ((select private.is_admin_user()) and (select private.has_admin_mfa()))
  with check ((select private.is_admin_user()) and (select private.has_admin_mfa()));

drop policy if exists "MFA administrators manage booking services"
  on public.booking_services;
create policy "MFA administrators manage booking services"
  on public.booking_services for all to authenticated
  using ((select private.is_admin_user()) and (select private.has_admin_mfa()))
  with check ((select private.is_admin_user()) and (select private.has_admin_mfa()));

drop policy if exists "MFA administrators manage booking hours"
  on public.booking_working_hours;
create policy "MFA administrators manage booking hours"
  on public.booking_working_hours for all to authenticated
  using ((select private.is_admin_user()) and (select private.has_admin_mfa()))
  with check ((select private.is_admin_user()) and (select private.has_admin_mfa()));

drop policy if exists "MFA administrators read appointments"
  on public.booking_appointments;
create policy "MFA administrators read appointments"
  on public.booking_appointments for select to authenticated
  using ((select private.is_admin_user()) and (select private.has_admin_mfa()));

drop function if exists public.booking_calendar_credentials();
create or replace function public.booking_calendar_credentials()
returns table (
  refresh_token_ciphertext text,
  refresh_token_iv text,
  refresh_token_tag text,
  google_calendar_id text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    secret.refresh_token_ciphertext,
    secret.refresh_token_iv,
    secret.refresh_token_tag,
    settings.google_calendar_id
  from public.booking_settings as settings
  join private.booking_calendar_secrets as secret on secret.id
  where settings.id;
$$;

create or replace function public.booking_calendar_metadata()
returns table (connected boolean, google_email text, google_calendar_id text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin_user())
     or not (select private.has_admin_mfa()) then
    raise exception using errcode = '42501', message = 'Not authorized';
  end if;

  return query
    select
      exists (select 1 from private.booking_calendar_secrets where id),
      (select secret.google_email
       from private.booking_calendar_secrets as secret where secret.id),
      settings.google_calendar_id
    from public.booking_settings as settings
    where settings.id;
end;
$$;

create or replace function public.booking_start_oauth_attempt(
  p_state text,
  p_capability text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin_user())
     or not (select private.has_admin_mfa()) then
    raise exception using errcode = '42501', message = 'Not authorized';
  end if;
  if char_length(p_state) not between 32 and 128
     or char_length(p_capability) not between 32 and 128 then
    raise exception using errcode = '22023', message = 'Invalid OAuth state';
  end if;

  delete from private.booking_oauth_attempts
  where expires_at <= now();
  insert into private.booking_oauth_attempts (state, capability, expires_at)
  values (p_state, p_capability, now() + interval '10 minutes');
end;
$$;

create or replace function public.booking_validate_oauth_attempt(
  p_state text,
  p_capability text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.booking_oauth_attempts
    where state = p_state
      and capability = p_capability
      and expires_at > now()
  );
$$;

create or replace function public.booking_complete_oauth(
  p_state text,
  p_capability text,
  p_google_email text,
  p_refresh_token_ciphertext text,
  p_refresh_token_iv text,
  p_refresh_token_tag text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if char_length(p_google_email) not between 3 and 254
     or char_length(p_refresh_token_ciphertext) not between 1 and 8192
     or char_length(p_refresh_token_iv) not between 12 and 32
     or char_length(p_refresh_token_tag) not between 12 and 32 then
    raise exception using errcode = '22023', message = 'Invalid OAuth data';
  end if;

  delete from private.booking_oauth_attempts
  where state = p_state
    and capability = p_capability
    and expires_at > now();
  if not found then
    raise exception using errcode = '42501', message = 'Invalid OAuth state';
  end if;

  insert into private.booking_calendar_secrets (
    id, google_email, refresh_token_ciphertext,
    refresh_token_iv, refresh_token_tag, updated_at
  )
  values (
    true, p_google_email, p_refresh_token_ciphertext,
    p_refresh_token_iv, p_refresh_token_tag, now()
  )
  on conflict (id) do update
  set google_email = excluded.google_email,
      refresh_token_ciphertext = excluded.refresh_token_ciphertext,
      refresh_token_iv = excluded.refresh_token_iv,
      refresh_token_tag = excluded.refresh_token_tag,
      updated_at = now();
end;
$$;

drop function if exists public.booking_public_services();
create or replace function public.booking_public_services()
returns table (
  id uuid,
  name text,
  description text,
  duration_minutes integer,
  price_min numeric,
  price_max numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    service.id,
    service.name,
    service.description,
    service.duration_minutes,
    service.price_min,
    service.price_max
  from public.booking_services as service
  cross join public.booking_settings as settings
  where settings.id
    and settings.bookings_enabled
    and service.is_active
    and service.price_min > 0
    and service.price_max >= service.price_min
    and exists (select 1 from private.booking_calendar_secrets where id)
  order by service.display_order, service.name;
$$;

drop function if exists public.booking_public_settings();
create or replace function public.booking_public_settings()
returns table (
  days_ahead integer,
  timezone text,
  slot_interval_minutes integer,
  buffer_minutes integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    settings.days_ahead,
    settings.timezone,
    settings.slot_interval_minutes,
    settings.buffer_minutes
  from public.booking_settings as settings
  where settings.id and settings.bookings_enabled
    and exists (select 1 from private.booking_calendar_secrets where id);
$$;

create or replace function public.booking_available_slots(
  p_service_id uuid,
  p_date date
)
returns table (starts_at timestamptz, ends_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  settings public.booking_settings%rowtype;
  service public.booking_services%rowtype;
  hours public.booking_working_hours%rowtype;
  slot_start timestamptz;
  slot_end timestamptz;
  duration interval;
  date_local date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select * into settings from public.booking_settings where id;
  select * into service
    from public.booking_services
    where booking_services.id = p_service_id and is_active;
  select * into hours
    from public.booking_working_hours
    where weekday = extract(isodow from p_date)::smallint and is_open;

  if not settings.bookings_enabled
     or service.id is null
     or hours.weekday is null
     or not exists (select 1 from private.booking_calendar_secrets where id)
     or p_date < date_local
     or p_date > date_local + settings.days_ahead then
    return;
  end if;

  duration := make_interval(mins => service.duration_minutes + settings.buffer_minutes);
  slot_start := (p_date + hours.opens_at) at time zone settings.timezone;
  slot_end := (p_date + hours.closes_at) at time zone settings.timezone;

  while slot_start + duration <= slot_end loop
    if slot_start >= now() + make_interval(mins => settings.min_notice_minutes)
       and (
         hours.break_starts_at is null
         or not (
           slot_start < ((p_date + hours.break_ends_at) at time zone settings.timezone)
           and slot_start + duration >
             ((p_date + hours.break_starts_at) at time zone settings.timezone)
         )
       )
       and not exists (
         select 1
         from public.booking_appointments as appointment
         where appointment.appointment_date = p_date
           and appointment.status in ('pending', 'confirmed')
           and (
             appointment.status = 'confirmed'
             or appointment.hold_expires_at > now()
           )
           and appointment.starts_at - make_interval(mins => settings.buffer_minutes)
             < slot_start + duration
           and appointment.ends_at + make_interval(mins => settings.buffer_minutes)
             > slot_start
       ) then
      starts_at := slot_start;
      ends_at := slot_start + make_interval(mins => service.duration_minutes);
      return next;
    end if;
    slot_start := slot_start + make_interval(mins => settings.slot_interval_minutes);
  end loop;
end;
$$;

create or replace function public.booking_hold(
  p_service_id uuid,
  p_starts_at timestamptz,
  p_customer_name text,
  p_phone_e164 text,
  p_rate_key text
)
returns table (result text, booking_id uuid, existing_date date)
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.booking_settings%rowtype;
  service public.booking_services%rowtype;
  existing_lock public.booking_phone_locks%rowtype;
  slot_row record;
  appointment_date date;
  ends_at timestamptz;
  phone_lock_until timestamptz;
  rate_count integer;
  new_id uuid;
begin
  if p_customer_name is null
     or char_length(trim(p_customer_name)) not between 2 and 100
     or p_phone_e164 is null
     or p_phone_e164 !~ '^\+55[1-9][0-9](9[0-9]{8}|[2-5][0-9]{7})$'
     or p_rate_key is null
     or char_length(p_rate_key) not between 32 and 128 then
    return query select 'invalid'::text, null::uuid, null::date;
    return;
  end if;

  delete from private.booking_rate_limits
  where updated_at <= now() - interval '1 day';

  insert into private.booking_rate_limits as current_limit (
    rate_key, window_started_at, request_count, updated_at
  )
  values (p_rate_key, now(), 1, now())
  on conflict (rate_key) do update
  set window_started_at =
        case when current_limit.window_started_at <= now() - interval '10 minutes'
          then now() else current_limit.window_started_at end,
      request_count =
        case when current_limit.window_started_at <= now() - interval '10 minutes'
          then 1 else current_limit.request_count + 1 end,
      updated_at = now()
  returning request_count into rate_count;

  if rate_count > 8 then
    return query select 'rate_limited'::text, null::uuid, null::date;
    return;
  end if;

  select * into settings from public.booking_settings where id;
  select * into service
    from public.booking_services
    where booking_services.id = p_service_id and is_active;
  appointment_date := (p_starts_at at time zone 'America/Sao_Paulo')::date;

  if not settings.bookings_enabled or service.id is null
     or appointment_date < (now() at time zone 'America/Sao_Paulo')::date
     or appointment_date >
       (now() at time zone 'America/Sao_Paulo')::date + settings.days_ahead then
    return query select 'unavailable'::text, null::uuid, null::date;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_phone_e164, 0));
  perform pg_advisory_xact_lock(hashtextextended(appointment_date::text, 0));

  update public.booking_appointments
  set status = 'expired', updated_at = now()
  where status = 'pending'
    and hold_expires_at <= now();
  delete from public.booking_phone_locks where expires_at <= now();

  select * into existing_lock
    from public.booking_phone_locks as phone_lock
    where phone_lock.phone_e164 = p_phone_e164
      and phone_lock.expires_at > now()
    for update;
  if found then
    return query
      select 'phone_locked'::text, null::uuid, appointment.appointment_date
      from public.booking_appointments as appointment
      where appointment.id = existing_lock.appointment_id;
    return;
  end if;

  select candidate.ends_at into ends_at
  from public.booking_available_slots(service.id, appointment_date) as candidate
  where candidate.starts_at = p_starts_at
  limit 1;
  if ends_at is null then
    return query select 'slot_unavailable'::text, null::uuid, null::date;
    return;
  end if;

  phone_lock_until :=
    ((appointment_date + 1)::timestamp at time zone 'America/Sao_Paulo');
  insert into public.booking_appointments (
    service_id, service_name, duration_minutes, customer_name, phone_e164,
    appointment_date, starts_at, ends_at, status, phone_lock_until, hold_expires_at
  )
  values (
    service.id, service.name, service.duration_minutes, trim(p_customer_name),
    p_phone_e164, appointment_date, p_starts_at, ends_at, 'pending',
    phone_lock_until, now() + interval '3 minutes'
  )
  returning id into new_id;

  insert into public.booking_phone_locks (phone_e164, appointment_id, expires_at)
  values (p_phone_e164, new_id, now() + interval '3 minutes');
  return query select 'held'::text, new_id, null::date;
end;
$$;

create or replace function public.booking_finalize(
  p_booking_id uuid,
  p_google_event_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  appointment public.booking_appointments%rowtype;
begin
  if p_google_event_id is null or char_length(p_google_event_id) not between 1 and 1024 then
    return false;
  end if;
  select * into appointment
    from public.booking_appointments
    where id = p_booking_id and status = 'pending'
      and hold_expires_at > now()
    for update;
  if not found then
    return false;
  end if;

  update public.booking_appointments
  set status = 'confirmed',
      google_event_id = p_google_event_id,
      hold_expires_at = null,
      updated_at = now()
  where id = p_booking_id;
  update public.booking_phone_locks
  set expires_at = appointment.phone_lock_until
  where appointment_id = p_booking_id;
  return true;
end;
$$;

create or replace function public.booking_fail(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.booking_appointments
  set status = 'failed', updated_at = now()
  where id = p_booking_id and status = 'pending';
  delete from public.booking_phone_locks
  where appointment_id = p_booking_id;
end;
$$;

create or replace function public.booking_admin_cancel(p_booking_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_id text;
begin
  if not (select private.is_admin_user())
     or not (select private.has_admin_mfa()) then
    raise exception using errcode = '42501', message = 'Not authorized';
  end if;

  update public.booking_appointments
  set status = 'cancelled', updated_at = now()
  where id = p_booking_id and status in ('pending', 'confirmed')
  returning google_event_id into event_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Appointment not found';
  end if;

  delete from public.booking_phone_locks where appointment_id = p_booking_id;
  return event_id;
end;
$$;

create or replace function public.booking_admin_save_schedule(
  p_slot_interval_minutes integer,
  p_buffer_minutes integer,
  p_min_notice_minutes integer,
  p_days_ahead integer,
  p_bookings_enabled boolean,
  p_google_calendar_id text,
  p_days jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin_user())
     or not (select private.has_admin_mfa()) then
    raise exception using errcode = '42501', message = 'Not authorized';
  end if;

  if p_slot_interval_minutes is null or p_slot_interval_minutes not between 5 and 120
     or p_buffer_minutes is null or p_buffer_minutes not between 0 and 120
     or p_min_notice_minutes is null or p_min_notice_minutes not between 0 and 10080
     or p_days_ahead is null or p_days_ahead not between 1 and 365
     or p_bookings_enabled is null
     or p_google_calendar_id is null
     or char_length(trim(p_google_calendar_id)) not between 1 and 255
     or p_days is null
     or jsonb_typeof(p_days) <> 'array'
     or jsonb_array_length(p_days) <> 7 then
    raise exception using errcode = '22023', message = 'Invalid booking schedule';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_days) as day(
      weekday smallint,
      is_open boolean,
      opens_at time,
      closes_at time,
      break_starts_at time,
      break_ends_at time
    )
    where day.weekday is null
       or day.weekday not between 1 and 7
       or day.is_open is null
       or (
         not day.is_open
         and (
           day.opens_at is not null
           or day.closes_at is not null
           or day.break_starts_at is not null
           or day.break_ends_at is not null
         )
       )
       or (
         day.is_open
         and (
           day.opens_at is null
           or day.closes_at is null
           or day.opens_at >= day.closes_at
           or (
             (day.break_starts_at is null) <> (day.break_ends_at is null)
           )
           or (
             day.break_starts_at is not null
             and (
               day.opens_at >= day.break_starts_at
               or day.break_starts_at >= day.break_ends_at
               or day.break_ends_at >= day.closes_at
             )
           )
         )
       )
  ) or (
    select count(distinct day.weekday) <> 7
    from jsonb_to_recordset(p_days) as day(weekday smallint)
  ) then
    raise exception using errcode = '22023', message = 'Invalid working hours';
  end if;

  if p_bookings_enabled and (
    not exists (select 1 from private.booking_calendar_secrets where id)
    or not exists (
      select 1
      from public.booking_services
      where is_active and price_min > 0 and price_max >= price_min
    )
    or not exists (
      select 1
      from jsonb_to_recordset(p_days) as day(weekday smallint, is_open boolean)
      where day.is_open
    )
  ) then
    raise exception using errcode = '22023', message = 'Calendar, priced active service and working hours are required';
  end if;

  update public.booking_settings
  set slot_interval_minutes = p_slot_interval_minutes,
      buffer_minutes = p_buffer_minutes,
      min_notice_minutes = p_min_notice_minutes,
      days_ahead = p_days_ahead,
      bookings_enabled = p_bookings_enabled,
      google_calendar_id = trim(p_google_calendar_id),
      updated_at = now()
  where id;

  insert into public.booking_working_hours (
    weekday, is_open, opens_at, closes_at, break_starts_at, break_ends_at
  )
  select
    day.weekday,
    day.is_open,
    day.opens_at,
    day.closes_at,
    day.break_starts_at,
    day.break_ends_at
  from jsonb_to_recordset(p_days) as day(
    weekday smallint,
    is_open boolean,
    opens_at time,
    closes_at time,
    break_starts_at time,
    break_ends_at time
  )
  on conflict (weekday) do update
  set is_open = excluded.is_open,
      opens_at = excluded.opens_at,
      closes_at = excluded.closes_at,
      break_starts_at = excluded.break_starts_at,
      break_ends_at = excluded.break_ends_at;
end;
$$;

revoke all on function public.booking_calendar_credentials() from public, anon, authenticated;
grant execute on function public.booking_calendar_credentials() to service_role;
revoke all on function public.booking_calendar_metadata() from public, anon;
grant execute on function public.booking_calendar_metadata() to authenticated;
revoke all on function public.booking_start_oauth_attempt(text, text) from public, anon;
grant execute on function public.booking_start_oauth_attempt(text, text) to authenticated;
revoke all on function public.booking_validate_oauth_attempt(text, text) from public, anon, authenticated;
grant execute on function public.booking_validate_oauth_attempt(text, text) to service_role;
revoke all on function public.booking_complete_oauth(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.booking_complete_oauth(text, text, text, text, text, text) to service_role;
revoke all on function public.booking_public_services() from public, anon, authenticated;
grant execute on function public.booking_public_services() to service_role;
revoke all on function public.booking_public_settings() from public, anon, authenticated;
grant execute on function public.booking_public_settings() to service_role;
revoke all on function public.booking_available_slots(uuid, date) from public, anon, authenticated;
grant execute on function public.booking_available_slots(uuid, date) to service_role;
revoke all on function public.booking_hold(uuid, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.booking_hold(uuid, timestamptz, text, text, text) to service_role;
revoke all on function public.booking_finalize(uuid, text) from public, anon, authenticated;
grant execute on function public.booking_finalize(uuid, text) to service_role;
revoke all on function public.booking_fail(uuid) from public, anon, authenticated;
grant execute on function public.booking_fail(uuid) to service_role;
revoke all on function public.booking_admin_cancel(uuid) from public, anon;
grant execute on function public.booking_admin_cancel(uuid) to authenticated;
revoke all on function public.booking_admin_save_schedule(integer, integer, integer, integer, boolean, text, jsonb) from public, anon;
grant execute on function public.booking_admin_save_schedule(integer, integer, integer, integer, boolean, text, jsonb) to authenticated;
