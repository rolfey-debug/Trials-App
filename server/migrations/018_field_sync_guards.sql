-- ===========================================================================
-- 018 — Field sync guards and the records the phone could not send before
-- ---------------------------------------------------------------------------
-- 1. A score corrected in the office keeps its corrected value when a phone
--    re-syncs an older field value for the same plot and measure. The phone
--    wins again only when it records a newer value (recorded_at after the
--    correction), or when it sends exactly the corrected value.
-- 2. A correction row re-sent by a phone keeps its original made_at, so an
--    office 'reinstate' made later still outranks the 'exclude' it lifted.
-- 3. corrections.assessment: which round a value correction belongs to.
-- 4. field_issues: spray-day issues logged on the phone (wrong bottle, drift)
--    with their fix, for the office correction log.
-- 5. field_site_records: the phone's site screen (cooperator and paddock
--    facts, fertiliser applications, notes) and the surveyed corner pegs.
-- 6. trial_activity: per-trial counts for the dashboard, so it no longer
--    loads every score row in the org to count them.
-- Additive only: no data is changed or removed.
-- ===========================================================================

alter table public.corrections add column if not exists assessment integer;

-- 1. Keep office corrections through phone re-syncs ---------------------------
create or replace function public.scores_guard_corrections()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c record;
begin
  select new_value, made_at into c
    from public.corrections
   where trial_id = new.trial_id
     and plot = new.plot
     and measure = new.measure
     and kind = 'value'
     and (assessment is null or assessment = new.assessment)
   order by made_at desc
   limit 1;
  if found and new.recorded_at <= c.made_at and new.value is distinct from c.new_value then
    new.value := old.value;
    new.note := old.note;
  end if;
  return new;
end
$$;

drop trigger if exists scores_guard_corrections on public.scores;
create trigger scores_guard_corrections
  before update of value on public.scores
  for each row
  when (old.value is distinct from new.value)
  execute function public.scores_guard_corrections();

-- 2. A re-sent correction keeps its time; its kind never changes -------------
create or replace function public.corrections_keep_made_at()
returns trigger
language plpgsql
as $$
begin
  new.kind := old.kind;
  if new.effective_t is not distinct from old.effective_t
     and new.new_value is not distinct from old.new_value
     and new.measure is not distinct from old.measure then
    new.made_at := old.made_at;
  end if;
  return new;
end
$$;

drop trigger if exists corrections_keep_made_at on public.corrections;
create trigger corrections_keep_made_at
  before update on public.corrections
  for each row
  execute function public.corrections_keep_made_at();

-- 4. Spray-day issues from the phone -------------------------------------------
create table if not exists public.field_issues (
  id          uuid primary key,
  trial_id    uuid not null references public.trials on delete cascade,
  plot        integer not null,
  kind        text not null,                 -- wrong bottle, drift, skip, note …
  text        text not null,
  status      text not null default 'open' check (status in ('open', 'fixed')),
  fix         text,
  correction  text,                          -- the correction-log line the phone wrote
  detail      jsonb not null default '{}',   -- {applied, intended} for a wrong bottle
  raised_by   uuid references public.people,
  raised_at   timestamptz not null,
  updated_at  timestamptz not null default now()
);
create index if not exists field_issues_trial_idx on public.field_issues (trial_id, status);

alter table public.field_issues enable row level security;
drop policy if exists field_issues_trial_all on public.field_issues;
create policy field_issues_trial_all on public.field_issues for all
  using (trial_id in (select id from public.trials where org_id = current_org()))
  with check (trial_id in (select id from public.trials where org_id = current_org()));

-- 5. The phone's site record ---------------------------------------------------
create table if not exists public.field_site_records (
  trial_id     uuid primary key references public.trials on delete cascade,
  cooperator   jsonb not null default '[]',   -- [[label, value], …]
  paddock      jsonb not null default '[]',
  fert         jsonb not null default '[]',   -- [{t, s, d}, …] as entered on the phone
  notes        text,
  corners      jsonb,                         -- {A:{lat,lng,accuracy}, B:{…}} once pinned
  bearing_deg  numeric,
  front_edge_m numeric,
  pinned       boolean not null default false,
  recorded_by  uuid references public.people,
  recorded_at  timestamptz not null default now()
);

alter table public.field_site_records enable row level security;
drop policy if exists field_site_records_trial_all on public.field_site_records;
create policy field_site_records_trial_all on public.field_site_records for all
  using (trial_id in (select id from public.trials where org_id = current_org()))
  with check (trial_id in (select id from public.trials where org_id = current_org()));

-- 6. Dashboard counts without loading every score -----------------------------
create or replace view public.trial_activity
with (security_invoker = true) as
select
  t.id as trial_id,
  (select count(*) from public.scores s where s.trial_id = t.id) as scores,
  (select count(distinct s.plot) from public.scores s where s.trial_id = t.id) as plots_scored,
  (select coalesce(sum(case when jsonb_typeof(o.detail -> 'sprayed') = 'array' then jsonb_array_length(o.detail -> 'sprayed') else 0 end), 0)
     from public.operations o where o.trial_id = t.id and o.kind = 'spray') as spray_ticks,
  greatest(
    (select max(s.recorded_at) from public.scores s where s.trial_id = t.id),
    (select max(o.performed_at) from public.operations o where o.trial_id = t.id)
  ) as last_activity,
  (select max(l.pushed_at) from public.sync_log l where l.payload ? t.id::text) as last_sync
from public.trials t;

comment on view public.trial_activity is 'Per-trial field activity for the office dashboard: score and plot counts, spray ticks, last field activity and the last phone sync that carried this trial.';
