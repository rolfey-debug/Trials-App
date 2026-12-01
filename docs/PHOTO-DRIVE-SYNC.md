# App photos to Google Drive

Photos taken on the phone go into the private `photos` storage bucket. The
`photos-to-drive` edge function copies each one into the shared Drive folder
**Trials 2026 / App photos / {trial name} / {YYYY-MM-DD} /** named
`{Site}_{date}_plot{plot}_T{treatment}_{hhmm}.jpg`, and writes the Drive file
id back onto the photo row (`photos.drive_id`, `drive_synced_at`). A failed
copy keeps its error on the row (`drive_error`) and is retried on the next run.
The bucket is never changed; Drive holds a copy.

A pg_cron job (`photos-to-drive`, every ten minutes, migration 016) calls the
function with the publishable key, 40 photos per run, so a day's photos are in
Drive within the hour and a backfill of a thousand takes an afternoon.

## One-time setup (Google side)

1. Google Cloud console, a project in the AGnVET Workspace: **APIs & Services →
   Enable APIs → Google Drive API**.
2. **IAM & Admin → Service accounts → Create service account** (name it
   `trials-photo-sync`). No roles needed. Open it, **Keys → Add key → JSON**,
   download the key file.
3. In Drive, share the **App photos** folder with the service account's email
   address (it ends in `.iam.gserviceaccount.com`) as **Editor**.
4. Supabase dashboard → **Edge Functions → Secrets**: set `GOOGLE_SA_KEY` to the
   whole contents of the JSON key file, and `DRIVE_ROOT_FOLDER` to the App
   photos folder id (the part of its URL after `/folders/`).

Files the service account creates are owned by it and count against its own
Drive quota (15 GB). If that ever fills, move App photos onto a shared drive and
add the service account as a member; the function already passes
`supportsAllDrives`.

## Checking it

```sql
select count(*) filter (where drive_id is not null) copied,
       count(*) filter (where drive_id is null and drive_error is null) waiting,
       count(*) filter (where drive_error is not null) failed
from photos;
select drive_error, count(*) from photos where drive_error is not null group by 1;
```

Function responses (one per run) are in `net._http_response`; a 500 with
"GOOGLE_SA_KEY or DRIVE_ROOT_FOLDER not set" means step 4 is outstanding.
