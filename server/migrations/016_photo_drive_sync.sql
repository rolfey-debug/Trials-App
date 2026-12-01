-- ===========================================================================
-- 016 — Mirror app photos to Google Drive
-- ---------------------------------------------------------------------------
-- The phone stores photos in the private `photos` bucket. The photos-to-drive
-- edge function (server/functions/photos-to-drive) copies each one into the
-- shared Drive folder beside the hand-sorted trial photos and records the
-- Drive file id here, so the photo row says where its copy lives. Nothing is
-- removed from the bucket. Additive only.
-- ===========================================================================

alter table public.photos
  add column if not exists drive_id        text,
  add column if not exists drive_synced_at timestamptz,
  add column if not exists drive_error     text;

create index if not exists photos_drive_pending_idx on public.photos (taken_at) where drive_id is null;

-- Every ten minutes, push the next batch. Cheap when there is nothing to do.
-- Same pattern as the weather-sync job: the function is called with the
-- publishable key (it is the key the apps carry) and does its work with the
-- service role inside the function.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'photos-to-drive') then
    perform cron.unschedule('photos-to-drive');
  end if;
  perform cron.schedule(
    'photos-to-drive',
    '*/10 * * * *',
    $job$
    select net.http_post(
      url := 'https://ebhsnggwekhfcpgnyxxs.supabase.co/functions/v1/photos-to-drive?limit=40',
      headers := jsonb_build_object(
        'Authorization', 'Bearer sb_publishable_jqRJrNZiyAqE5wcH23Oo3g_JlQqcFWk',
        'Content-Type', 'application/json'
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 58000
    );
    $job$
  );
end $$;
