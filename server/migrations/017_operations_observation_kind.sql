-- ===========================================================================
-- 017 — Observations as an operation kind
-- ---------------------------------------------------------------------------
-- A dated field observation (disease levels, pests, weeds, conditions, who
-- looked and what they saw) sits in the same timeline as sowing, fertiliser
-- and spray passes, so the operations table takes kind = 'observation'. The
-- detail jsonb carries the note and any structured levels; conditions carries
-- the weather at the time, as for a spray. Additive only.
-- ===========================================================================

alter table public.operations drop constraint if exists operations_kind_check;
alter table public.operations add constraint operations_kind_check
  check (kind = any (array['sow'::text, 'fertilise'::text, 'spray'::text, 'observation'::text]));
