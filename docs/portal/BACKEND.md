# Backend setup (Supabase)

Project: `https://ebhsnggwekhfcpgnyxxs.supabase.co` (Sydney, `ap-southeast-2`) —
the publishable key is embedded in the apps (`shared/supa.ts`); it is public by
design and only grants what row-level security allows.

> This is the second project: the original (`lwudweiuihcdksageaxs`, wrong
> region, open signup) was replaced per [`docs/REGION-MOVE.md`](../REGION-MOVE.md)
> and should be paused, then deleted. A fresh project is set up by running
> `server/fresh-project.sql` (`npm run sql:fresh`) — 001+003+004 in one paste,
> invite-only from the start — so the migration steps below are history, not
> instructions.

## One manual step: apply the migration

1. Open the project's **SQL editor** (supabase.com dashboard → SQL editor).
2. Paste the whole of [`server/migrations/001_init.sql`](../../server/migrations/001_init.sql).
3. Run. (Once — it creates the schema, RLS, signup trigger, photo bucket,
   and seeds the AGnVET org + the Matong and Ganmain sites/trials.)

Optional but recommended for a smoother first sign-in:
**Authentication → Sign In / Up → Email → turn OFF "Confirm email"** —
otherwise the first sign-in from the field app sends a confirmation email
that must be clicked before the session goes live.

Check status any time with `node server/check-db.mjs`.

## How the apps use it

- **Field app**: the login screen now does real Supabase auth — an unknown
  email self-provisions an account (everyone lands in the AGnVET org as
  `agronomist`; adjust roles in the `people` table). Passwords shorter than
  6 characters skip the backend entirely and enter the offline demo, so
  nothing ever blocks field work. **Storage & sync → Sync now** pushes
  scores, corrections and photo metadata as idempotent upserts (stable ids,
  last-write-wins) plus a `sync_log` entry — safe to repeat after days
  offline. The local IndexedDB copy remains authoritative on the phone.
- **Portal**: the sidebar shows live backend state (connected / migration
  pending / offline). Reading trials + field data into the dashboard is the
  next wiring step now the tables exist.
- Seeded fixed ids (org, sites, the two 2026 trials) live in
  `shared/supa.ts` so field pushes land against the right rows.

## Field sync contract (Dec 2026, migration 018)

What travels phone → office on every push (all idempotent upserts, stable ids):

- `scores` — every round; a value the office has corrected since it was
  recorded is left alone (the trigger `scores_guard_corrections` keeps the
  corrected value server-side too, until the phone records a newer one).
  A voided value syncs as a null score plus a `value` correction with the
  old value and the reason — nothing is deleted.
- `corrections` — relabel / exclude from spray-day fixes, voids. A re-sent
  row keeps its original `made_at` (`corrections_keep_made_at`), so an office
  `reinstate` made later still wins.
- `operations` — one `spray` row per timing (A, B, C …) with mix and spray
  ticks, the conditions record and, when bike guidance ran, the as-applied
  centrelines.
- `field_issues` — spray-day issues with their fix and correction text.
- `field_site_records` — the phone's site screen (cooperator, paddock, fert,
  notes) and the pinned corner pegs.
- `plots` — once the corners are pinned, the surveyed plot polygons replace
  the planned block (`planned=false`, `source='pegged'`), sent again only
  when the corners move.
- `photos` rows then the blobs; `sync_log` per push.

Pushes happen on **Sync now**, when the phone comes back online, and 20 s
after the last queued change while online and signed in.

Office → phone on every pull: approved and active trials with treatments,
assessments, spray timings, documents filed against the trial, site features
(buffers, gates, power lines, hazards) and the plot polygons; the measure
library; recheck requests (`RECHECK`, `PROVISIONAL`, `MARGINAL`, `PLOT
DAMAGE` in a score note).

Not synced, by design: trials created on the phone (trial creation lives in
the office approval flow), people and invites (roles need migration 005 and a
sign-up decision first).

## What stays client-side for now

- The APVMA product database ships as static JSON in both apps (fast,
  offline-friendly). Seeding the `products` table for server-side search
  needs a service-role key and can wait.
- Photo *blobs* stay in IndexedDB; only metadata syncs. Uploading originals
  to the `photos` storage bucket is wired-ready (bucket + policies exist).
