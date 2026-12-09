
-- ============================================================
-- Smart Destination Discovery: Individual Attractions
-- Migration: 20261207000013
-- ============================================================

-- 1. Create individual destination attractions.

create table public.destination_places (
  id uuid primary key default gen_random_uuid(),

  destination_id uuid not null
    references public.destinations(id) on delete cascade,

  name text not null
    check (char_length(trim(name)) between 2 and 120),

  slug text not null
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),

  category text not null default 'other'
    check (category in (
      'viewpoint',
      'temple',
      'waterfall',
      'lake',
      'trek',
      'monastery',
      'heritage',
      'adventure',
      'wildlife',
      'town',
      'other'
    )),

  summary text,
  description text,

  image_path text,

  latitude numeric(9,6),
  longitude numeric(9,6),

  best_time text,
  visit_duration text,

  tags text[] not null default '{}',

  is_active boolean not null default true,
  sort_order integer not null default 100,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint destination_places_slug_unique
    unique (destination_id, slug),

  constraint destination_places_coordinates_check
    check (
      (
        latitude is null
        and longitude is null
      )
      or (
        latitude is not null
        and longitude is not null
        and latitude between -90 and 90
        and longitude between -180 and 180
      )
    )
);

-- 2. Indexes for search, filtering and sorting.

create index destination_places_destination_idx
  on public.destination_places (
    destination_id,
    sort_order,
    name
  );

create index destination_places_active_idx
  on public.destination_places (
    is_active,
    sort_order
  );

-- 3. Automatically maintain updated_at.

create trigger destination_places_set_updated_at
  before update on public.destination_places
  for each row
  execute function public.set_updated_at();

-- 4. Enable Row Level Security.

alter table public.destination_places
  enable row level security;

grant select
  on public.destination_places
  to anon, authenticated;

grant insert, update, delete
  on public.destination_places
  to authenticated;

-- 5. Public users can read active attractions.
-- Authorized staff can also read inactive attractions.

create policy "destination places readable"
  on public.destination_places
  for select
  to anon, authenticated
  using (
    is_active
    or (select public.is_staff())
  );

-- 6. Only active owners with valid MFA can insert attractions.

create policy "owners insert destination places"
  on public.destination_places
  for insert
  to authenticated
  with check (
    (select public.is_owner())
  );

-- 7. Only active owners with valid MFA can update attractions.

create policy "owners update destination places"
  on public.destination_places
  for update
  to authenticated
  using (
    (select public.is_owner())
  )
  with check (
    (select public.is_owner())
  );

-- 8. Only active owners with valid MFA can delete attractions.

create policy "owners delete destination places"
  on public.destination_places
  for delete
  to authenticated
  using (
    (select public.is_owner())
  );

-- 9. Seed attractions from existing destination places.
-- Existing destinations.places arrays remain unchanged.
-- Re-running the insert does not create duplicate records.

insert into public.destination_places (
  destination_id,
  name,
  slug,
  category,
  sort_order
)
select
  d.id,
  trim(p.place_name),

  trim(both '-' from regexp_replace(
    lower(trim(p.place_name)),
    '[^a-z0-9]+',
    '-',
    'g'
  )),

  case
    when lower(p.place_name) ~ 'temple|church|sahib'
      then 'temple'

    when lower(p.place_name) ~ 'waterfall|falls'
      then 'waterfall'

    when lower(p.place_name) ~ 'lake'
      then 'lake'

    when lower(p.place_name) ~ 'trek|trail|peak'
      then 'trek'

    when lower(p.place_name) ~ 'monastery'
      then 'monastery'

    when lower(p.place_name) ~ 'fort|museum|heritage'
      then 'heritage'

    when lower(p.place_name) ~ 'rafting|paragliding|adventure'
      then 'adventure'

    when lower(p.place_name) ~ 'sanctuary|wildlife'
      then 'wildlife'

    when lower(p.place_name) ~ 'valley|point|ridge|pass'
      then 'viewpoint'

    when lower(p.place_name) ~ 'manali|shimla|kasol|kaza|chitkul'
      then 'town'

    else 'other'
  end,

  100

from public.destinations d

cross join lateral unnest(d.places) as p(place_name)

where d.is_active = true
  and trim(p.place_name) <> ''

  and trim(both '-' from regexp_replace(
    lower(trim(p.place_name)),
    '[^a-z0-9]+',
    '-',
    'g'
  )) <> ''

on conflict (destination_id, slug)
do nothing;

-- ============================================================
-- End of migration
-- ============================================================
