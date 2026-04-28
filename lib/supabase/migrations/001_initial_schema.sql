-- Egaña Automotriz — esquema para API Node (usa SUPABASE_SERVICE_ROLE_KEY en el servidor).
-- Ejecutar en Supabase: SQL Editor → New query → pegar y Run.

create table if not exists public.profiles (
  id text primary key,
  name text not null,
  rut text not null,
  email text not null,
  phone text not null,
  plate text not null,
  vehicle_model text not null,
  vehicle_category text not null check (vehicle_category in ('city', 'suv', 'pickup')),
  created_at timestamptz not null default now()
);

create unique index if not exists profiles_email_lower_idx on public.profiles (lower(email));
create unique index if not exists profiles_rut_norm_idx on public.profiles (upper(replace(rut, '.', '')));

create table if not exists public.services (
  id text primary key,
  name text not null,
  description text not null
);

create table if not exists public.schedule_slots (
  slot_time text primary key
);

create table if not exists public.vehicle_prices (
  service_id text primary key references public.services (id) on delete cascade,
  price_city integer not null default 0,
  price_suv integer not null default 0,
  price_pickup integer not null default 0
);

create table if not exists public.bookings (
  id text primary key,
  profile_id text not null references public.profiles (id) on delete cascade,
  service_id text not null,
  booking_date date not null,
  booking_time text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  constraint bookings_slot_unique unique (booking_date, booking_time)
);

create index if not exists bookings_profile_id_idx on public.bookings (profile_id);
create index if not exists bookings_date_idx on public.bookings (booking_date);

-- Opcional: RLS (la API usa service_role y no depende de políticas).
alter table public.profiles enable row level security;
alter table public.services enable row level security;
alter table public.schedule_slots enable row level security;
alter table public.vehicle_prices enable row level security;
alter table public.bookings enable row level security;

-- Sin políticas = nadie con anon/authenticated; el service_role del backend ignora RLS.
