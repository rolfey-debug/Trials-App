-- ===========================================================================
-- 014 — On-site weather station loggers, beside the daily SILO grid
-- ---------------------------------------------------------------------------
-- site_weather keeps the daily SILO grid (one row per site and day). The
-- loggers record every 15 minutes: rain, air temperature, humidity, and soil
-- moisture and temperature at 10–80 cm. They are kept whole in their own
-- table and summarised to days by a view, so the two sources sit side by
-- side and nothing from SILO is overwritten.
--
-- A station can stand for more than one site (two trials on one paddock) and
-- a site can have more than one station, so the link is an array of sites.
-- Logger clocks run on local wall time (they follow daylight saving), so the
-- timestamp is stored as the logger wrote it plus the zone to interpret it.
-- Additive only. Org-scoped RLS through the sites a station stands for.
-- ===========================================================================

create table if not exists public.weather_stations (
  station     text primary key,                      -- short code, e.g. ringwood-1
  label       text not null,
  site_ids    uuid[] not null default '{}',          -- sites this station stands for
  lat         double precision,
  lng         double precision,
  tz          text not null default 'Australia/Sydney',
  notes       text,
  created_at  timestamptz not null default now()
);

create table if not exists public.weather_station_readings (
  station     text not null references public.weather_stations on delete cascade,
  ts_local    timestamp not null,                     -- logger wall-clock time
  rain_mm     numeric,
  air_temp_c  numeric,
  rh_pct      numeric,
  sm_10 numeric, sm_20 numeric, sm_30 numeric, sm_40 numeric,
  sm_50 numeric, sm_60 numeric, sm_70 numeric, sm_80 numeric,  -- soil moisture vol%
  st_10 numeric, st_20 numeric, st_30 numeric, st_40 numeric,
  st_50 numeric, st_60 numeric, st_70 numeric, st_80 numeric,  -- soil temperature °C
  imported_at timestamptz not null default now(),
  primary key (station, ts_local)
);
create index if not exists weather_station_readings_day
  on public.weather_station_readings (station, ((ts_local)::date));

alter table public.weather_stations         enable row level security;
alter table public.weather_station_readings enable row level security;

drop policy if exists weather_stations_org_all on public.weather_stations;
create policy weather_stations_org_all on public.weather_stations for all
  using (site_ids && (select coalesce(array_agg(id), '{}') from public.sites where org_id = current_org()))
  with check (site_ids && (select coalesce(array_agg(id), '{}') from public.sites where org_id = current_org()));

drop policy if exists weather_station_readings_org_all on public.weather_station_readings;
create policy weather_station_readings_org_all on public.weather_station_readings for all
  using (station in (select station from public.weather_stations))
  with check (station in (select station from public.weather_stations));

-- Daily summary per station, on the logger's local calendar day (midnight to
-- midnight, unlike SILO's 9am-to-9am rain day). complete = all 96 readings.
create or replace view public.weather_station_daily
  with (security_invoker = true) as
select station,
       ts_local::date                 as date,
       sum(rain_mm)                   as rain,
       min(air_temp_c)                as min_temp,
       max(air_temp_c)                as max_temp,
       avg(rh_pct)                    as mean_rh,
       avg(sm_10)                     as sm_10,
       avg(st_10)                     as st_10,
       count(*)                       as n_readings,
       count(*) = 96                  as complete
from public.weather_station_readings
group by station, ts_local::date;

-- Both sources per site, one row per site, day and source.
create or replace view public.site_weather_sources
  with (security_invoker = true) as
select site_id, date, min_temp, max_temp, rain, source
from public.site_weather
union all
select s.site_id, d.date, d.min_temp, d.max_temp, d.rain, 'logger:' || d.station
from public.weather_station_daily d
join (select station, unnest(site_ids) as site_id from public.weather_stations) s using (station);

-- The four 2026 loggers. Site ids are the trial sites each station sits on.
insert into public.weather_stations (station, label, site_ids, notes) values
  ('ringwood-1',    'Ringwood trial site 1',    array['00000000-0000-0000-0000-000000000013']::uuid[], 'Logger export 2026-06-22 to 2026-11-06'),
  ('ringwood-2',    'Ringwood trial site 2',    array['00000000-0000-0000-0000-000000000013']::uuid[], 'Logger export 2026-06-22 to 2026-11-25; air temp/RH sensor blank for ~8 days'),
  ('matong-3',      'Matong trial site 3',      array['00000000-0000-0000-0000-000000000011']::uuid[], 'Logger export 2026-07-31 to 2026-10-29'),
  ('junee-reefs-4', 'Junee Reefs trial site 4', array['00000000-0000-0000-0000-000000001018','00000000-0000-0000-0000-000000001032']::uuid[], 'Logger export 2026-07-20 to 2026-10-29; 33 logging gaps, soil probes blank for about a quarter of readings')
on conflict (station) do nothing;
