-- ===========================================================================
-- 015 — A 'reinstate' correction lifts an earlier provisional exclusion
-- ---------------------------------------------------------------------------
-- An 'exclude' correction sets a plot (or one measure of it) aside from the
-- means. When the field check clears the plot, nothing is deleted: a
-- 'reinstate' row for the same plot and measure, made later, cancels the
-- exclusion and carries the reason. The report and the one-pager honour the
-- later of the two. Additive only.
-- ===========================================================================

alter table public.corrections drop constraint if exists corrections_kind_check;
alter table public.corrections add constraint corrections_kind_check
  check (kind = any (array['relabel'::text, 'exclude'::text, 'value'::text, 'reinstate'::text]));
