/**
 * Field-app backend bridge: real Supabase auth + sync push, always falling
 * back to the offline demo path — the app's offline-first promise is that
 * nothing here ever blocks field work.
 */
import { insert, refresh, select, signInOrUp, stableId, updatePassword, uploadObject, upsertOn, ORG_ID, TRIAL_IDS, type AuthResult, type Session } from '../../shared/supa'
import { idb } from '../store/idb'
import type { AppState, StoredPlot, TrialDoc, TrialState } from '../store/types'
import { isUuid, listOfficeTrials, loadOfficeMeasures, loadOfficePlots, refreshedOfficeDocs, storedPlotsFrom } from './pullTrials'
import { officePlot } from './trial'
import { loadJob, loadSettings } from '../guidance/job'
import { asAppliedFrom, dropCorrected, issueRows, operationRows, pegKey, peggedPlotRows, scoreRows, siteRecordRow, voidRows, type AsApplied, type ValueCorrection } from './syncRows'

const KEY = 'tw.supaSession'

export function savedSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Session) : null
  } catch {
    return null
  }
}

function persist(s: Session | null) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s))
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode */
  }
}

export async function login(email: string, password: string): Promise<AuthResult> {
  const res = await signInOrUp(email, password)
  if (res.mode === 'online') persist(res.session)
  return res
}

export function logout() {
  persist(null)
}

/** 'ok' | 'offline' (no online session / unreachable) | 'failed' (rejected). */
export async function changePassword(pw: string): Promise<'ok' | 'offline' | 'failed'> {
  const token = await activeToken()
  if (!token) return 'offline'
  return (await updatePassword(token, pw)) ? 'ok' : 'failed'
}

/** Valid access token, refreshing when close to expiry; null = not signed in online. */
export async function activeToken(): Promise<string | null> {
  let s = savedSession()
  if (!s) return null
  if (s.expires_at * 1000 < Date.now()) {
    const next = await refresh(s)
    if (!next) return null
    persist(next)
    s = next
  }
  return s.access_token
}

/** Map a local trial id to its seeded backend uuid (locally-added trials stay
 * local). Staged rollout — a trial syncs once its rows exist in Sydney, since
 * pushing an unmapped trial would fail its foreign keys and mark the whole
 * sync red. Re-add lines here as trials go live. */
function trialUuid(localId: string): string | null {
  // Trials pulled from the office portal are keyed by their backend uuid.
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(localId)) return localId
  const k = localId.toLowerCase()
  if (k.includes('matong')) return TRIAL_IDS.matong
  if (k.includes('flutriafol')) return TRIAL_IDS.flutriafol
  if (k.includes('ringwood')) return TRIAL_IDS.ringwood
  return null
}

/**
 * Push field data for every syncable trial to Supabase. Idempotent: row ids
 * are deterministic, upserts are last-write-wins — safe to call after every
 * change or after days offline. Best-effort by design.
 */
/** Upload photo files that haven't reached the org bucket yet (F24). Returns
 * the local photo ids that landed, so the store can mark them uploaded.
 * Sequential and best-effort: a dropped connection just leaves the remainder
 * for the next sync. */
export interface RecheckItem {
  plot: number
  measure: string
  value: number
  note: string
}

/** Scores flagged for a field recheck — provisional values, marginal plots
 * and plot-damage notes live in the score notes on the server (transcript
 * parsing writes them there), as do the office's RECHECK requests. Online-only; null means offline or signed out,
 * and the Assess screen just hides the pill. */
export async function fetchRecheckList(localId: string): Promise<RecheckItem[] | null> {
  const token = await activeToken()
  const trial_id = trialUuid(localId)
  if (!token || !trial_id) return null
  return select<RecheckItem>(
    'scores',
    `select=plot,measure,value,note&trial_id=eq.${trial_id}&or=(note.ilike.*PROVISIONAL*,note.ilike.*MARGINAL*,note.ilike.*PLOT%20DAMAGE*,note.ilike.*RECHECK*)&order=plot.asc`,
    token
  )
}

export async function uploadPendingPhotos(st: AppState): Promise<string[]> {
  const token = await activeToken()
  if (!token) return []
  const done: string[] = []
  for (const [localId, ts] of Object.entries(st.trialState)) {
    const trial_id = trialUuid(localId)
    if (!trial_id) continue
    for (const p of ts.photos) {
      if (!p.stored || p.uploaded) continue
      try {
        const blob = await idb.getPhoto(p.id)
        if (!blob) continue
        const ok = await uploadObject('photos', `${ORG_ID}/${trial_id}/${p.id}.jpg`, blob, token)
        if (ok) done.push(p.id)
      } catch {
        /* next sync retries */
      }
    }
  }
  return done
}

export interface PushResult {
  ok: boolean
  /** Trials whose pegged corners reached the office this push, with the key
   * that was sent (store writes it to site.pegsPushedKey). */
  pegged: Record<string, string>
}

export async function pushToBackend(st: AppState): Promise<PushResult> {
  const token = await activeToken()
  if (!token) return { ok: false, pegged: {} }
  const results: boolean[] = []
  const pegged: Record<string, string> = {}
  const summary: Record<string, PushCounts> = {}
  for (const localId of Object.keys(st.trials)) {
    const trial_id = trialUuid(localId)
    const ts = st.trialState[localId]
    if (!trial_id || !ts) continue
    // one trial's push dying on a dropped connection (paddock signal) must
    // not take the rest of the trials, or the sync_log row, down with it
    const counts = await pushTrial(trial_id, ts, token, st.trials[localId]).catch(() => null)
    if (!counts) {
      results.push(false)
      continue
    }
    results.push(true)
    if (counts.pegKey) pegged[localId] = counts.pegKey
    if (counts.scores + counts.corrections + counts.photos + counts.spray + counts.issues + counts.plots > 0) summary[localId] = counts
  }
  if (!results.length) return { ok: false, pegged }
  await insert(
    'sync_log',
    [
      {
        org_id: ORG_ID,
        device: navigator.userAgent.slice(0, 120),
        items: st.syncQueue.filter((q) => !q.synced).length,
        payload: summary,
      },
    ],
    token,
  )
  return { ok: results.every(Boolean), pegged }
}

interface PushCounts {
  scores: number
  corrections: number
  photos: number
  spray: number
  issues: number
  plots: number
  site: number
  pegKey?: string
}

/** The signed-in auth uid (same id as the people row), from the JWT. */
function subjectOf(token: string): string | null {
  try {
    return (JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: string }).sub ?? null
  } catch {
    return null
  }
}

/** Office value corrections for a trial, so the push leaves corrected rows
 * alone (migration 018's trigger guards them server-side as well). */
async function loadValueCorrections(trial_id: string, token: string): Promise<ValueCorrection[]> {
  const rows = await select<ValueCorrection>('corrections', `select=plot,measure,assessment,made_at&trial_id=eq.${trial_id}&kind=eq.value`, token)
  return rows ?? []
}

/** The guidance job for a trial as an as-applied record per timing. The job
 * is one per trial on the phone, so it rides with the timing being sprayed. */
function asAppliedByTiming(trial_id: string, ts: TrialState, doc: TrialDoc | undefined): Record<string, AsApplied | null> {
  const widths = Object.fromEntries(Object.entries(loadSettings().booms).map(([k, b]) => [k, b.widthM]))
  const aa = asAppliedFrom(loadJob(trial_id), widths) ?? asAppliedFrom(loadJob(doc?.id ?? trial_id), widths)
  if (!aa) return {}
  const timing = ts.sprayTiming ?? 'A'
  return { [timing]: aa }
}

async function pushTrial(trial_id: string, ts: TrialState, token: string, doc?: TrialDoc): Promise<PushCounts | null> {
  const plotOf = (pid: number | string) => officePlot(doc, pid)
  const assessor = subjectOf(token)

  // scores for every round, minus rows the office has corrected since
  const voids = voidRows(trial_id, ts, doc, assessor)
  const voidedIds = new Set(voids.scores.map((r) => r.id))
  const corrected = await loadValueCorrections(trial_id, token)
  const scores = [...dropCorrected(scoreRows(trial_id, ts, doc, assessor).filter((r) => !voidedIds.has(r.id)), corrected), ...voids.scores]

  const correctionRows: unknown[] = [
    ...Object.entries(ts.relabel).map(([pid, t]) => ({
      id: stableId(trial_id, 'relabel', plotOf(pid)),
      trial_id,
      plot: plotOf(pid),
      kind: 'relabel',
      effective_t: t,
      made_at: new Date().toISOString(),
    })),
    ...ts.excluded.map((pid) => ({
      id: stableId(trial_id, 'exclude', plotOf(pid)),
      trial_id,
      plot: plotOf(pid),
      kind: 'exclude',
      made_at: new Date().toISOString(),
    })),
    ...voids.corrections,
  ]

  const photoRows = ts.photos.map((p) => ({
    id: stableId(trial_id, 'photo', p.id),
    trial_id,
    plot: plotOf(p.pid),
    // Org-partitioned path: migration 004 scopes the bucket policy on the
    // first segment, so blobs can only ever be read within their own org.
    storage_path: `${ORG_ID}/${trial_id}/${p.id}.jpg`,
    // the moment the photo was taken (the id ends in its epoch ms), never the
    // sync time: rows are upserted on every push
    taken_at: new Date(Number(p.id.split('-').pop()) || Date.now()).toISOString(),
    meta: { flagged: p.flagged, trt: p.trt, sizeKB: p.sizeKB ?? null, label: p.date, lat: p.lat ?? null, lng: p.lng ?? null },
  }))

  // Spray-day record: one operations row per timing sprayed, upserted on
  // every push, so the office sees mix and spray ticks, the conditions
  // record and the bike's as-applied lines the moment the phone syncs.
  const operationRows_ = operationRows(trial_id, ts, doc, asAppliedByTiming(trial_id, ts, doc))
  const issues = issueRows(trial_id, ts, doc, assessor)
  const site = siteRecordRow(trial_id, ts, assessor)

  // Pegged corners: the surveyed plot polygons travel once per corner fix.
  const key = pegKey(ts.site)
  const plotRows = key && key !== ts.site.pegsPushedKey && doc ? peggedPlotRows(trial_id, ts, doc) ?? [] : []

  // corrections first so the server guard sees a void before its null score
  const okCorr = await insert('corrections', correctionRows, token, { upsert: true })
  const ok = await Promise.all([
    insert('scores', scores, token, { upsert: true }),
    insert('photos', photoRows, token, { upsert: true }),
    insert('operations', operationRows_, token, { upsert: true }),
    insert('field_issues', issues, token, { upsert: true }),
    site ? insert('field_site_records', [site], token, { upsert: true }) : Promise.resolve(true),
    plotRows.length ? upsertOn('plots', plotRows, 'trial_id,plot', token) : Promise.resolve(true),
  ])
  if (!okCorr || !ok.every(Boolean)) return null
  return {
    scores: scores.length,
    corrections: correctionRows.length,
    photos: photoRows.length,
    spray: operationRows_.length,
    issues: issues.length,
    plots: plotRows.length,
    site: site ? 1 : 0,
    ...(plotRows.length && key ? { pegKey: key } : {}),
  }
}

/** Pull the current office design for every office trial on this phone.
 * Returns nothing offline or when nothing is signed in. */
export async function refreshOfficeTrials(st: AppState): Promise<Array<{ doc: TrialDoc; plots: StoredPlot[] }>> {
  if (!Object.keys(st.trials).some(isUuid)) return []
  const token = await activeToken()
  if (!token) return []
  const [office, lib] = await Promise.all([listOfficeTrials(token), loadOfficeMeasures(token)])
  if (!office) return []
  const docs = refreshedOfficeDocs(st.trials, office, lib ?? [])
  const out: Array<{ doc: TrialDoc; plots: StoredPlot[] }> = []
  for (const doc of docs) {
    const rows = await loadOfficePlots(doc.id, token).catch(() => null)
    out.push({ doc, plots: storedPlotsFrom(rows ?? [], doc) })
  }
  return out
}

