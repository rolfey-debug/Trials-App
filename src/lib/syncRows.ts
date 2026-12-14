/**
 * Pure row builders for the phone → office sync (lib/backend pushes them).
 * Everything here is deterministic and side-effect free so test/syncRows.test.ts
 * can pin the shapes the office reads: ids are stable per (trial, thing), so
 * every push is an idempotent upsert.
 */
import { stableId } from '../../shared/supa'
import { polygonWkt, type LatLng } from '../../shared/geometry'
import { Frame } from '../guidance/engine'
import type { SavedJob } from '../guidance/job'
import { gridFromCorners } from '../gps/geo'
import type { Score, SiteInfo, SprayRun, TrialDoc, TrialState } from '../store/types'
import { isTreatmentCell, officePlot, repOf, rowOf, posOf } from './trial'

// --- spray runs per timing -----------------------------------------------------

export const DEFAULT_TIMINGS = ['A', 'B']

/** Timings the trial sprays on: the office plan, else A and B. */
export function timingKeys(doc: Pick<TrialDoc, 'timingKeys'> | undefined): string[] {
  return doc?.timingKeys?.length ? doc.timingKeys : DEFAULT_TIMINGS
}

const emptyRun = (): SprayRun => ({ mixDone: {}, sprDone: {}, conditions: {} })

/** The run for one timing. A is the legacy trio on TrialState (every install
 * before Dec 2026 scored its first spray there); later timings live in
 * sprayRuns. Returns a fresh empty run for a timing nothing has touched. */
export function sprayRun(ts: Pick<TrialState, 'mixDone' | 'sprDone' | 'conditions' | 'sprayRuns'>, timing: string): SprayRun {
  if (timing === 'A') return { mixDone: ts.mixDone ?? {}, sprDone: ts.sprDone ?? {}, conditions: ts.conditions ?? {} }
  return ts.sprayRuns?.[timing] ?? emptyRun()
}

/** Mutate the run for a timing in place on a draft TrialState. */
export function withSprayRun(ts: TrialState, timing: string, fn: (run: SprayRun) => void): void {
  if (timing === 'A') {
    fn({ mixDone: ts.mixDone, sprDone: ts.sprDone, conditions: ts.conditions })
    return
  }
  ts.sprayRuns ??= {}
  ts.sprayRuns[timing] ??= emptyRun()
  fn(ts.sprayRuns[timing])
}

const runHasContent = (r: SprayRun) => Object.keys(r.mixDone).length + Object.keys(r.sprDone).length + Object.keys(r.conditions).length > 0

/** Every timing with something recorded, A first then the rest in plan order. */
export function sprayRuns(ts: Pick<TrialState, 'mixDone' | 'sprDone' | 'conditions' | 'sprayRuns'>, doc?: Pick<TrialDoc, 'timingKeys'>): Record<string, SprayRun> {
  const out: Record<string, SprayRun> = {}
  const keys = [...new Set([...timingKeys(doc), ...Object.keys(ts.sprayRuns ?? {})])]
  for (const k of keys) {
    const r = sprayRun(ts, k)
    if (runHasContent(r)) out[k] = r
  }
  return out
}

// --- as-applied record from bike guidance ----------------------------------

export interface AsApplied {
  passes: number
  lengthM: number
  /** boom width × distance, before overlap — the raster total lives on the phone */
  areaM2Approx: number
  /** centreline per pass as [lat, lng] pairs, thinned to MAX_AS_APPLIED_PTS */
  lines: Array<{ boom: string; pts: Array<[number, number]> }>
}

export const MAX_AS_APPLIED_PTS = 1500

/** The guidance job's sprayed strips as geographic centrelines the office can
 * draw. Strips are stored in metres from the job origin; thinning keeps the
 * record under MAX_AS_APPLIED_PTS points however long the day was. */
export function asAppliedFrom(job: Pick<SavedJob, 'origin' | 'strips'> | null | undefined, boomWidthM: Record<string, number>): AsApplied | null {
  if (!job?.origin || !job.strips?.length) return null
  const frame = new Frame(job.origin)
  const total = job.strips.reduce((n, s) => n + s.pts.length, 0)
  const step = Math.max(1, Math.ceil(total / MAX_AS_APPLIED_PTS))
  let lengthM = 0
  let areaM2 = 0
  const lines: AsApplied['lines'] = []
  for (const s of job.strips) {
    const w = boomWidthM[s.boom] ?? 0
    const pts: Array<[number, number]> = []
    let prev: { e: number; n: number } | null = null
    s.pts.forEach((p, i) => {
      const c = { e: (p.l.e + p.r.e) / 2, n: (p.l.n + p.r.n) / 2 }
      if (prev) {
        const d = Math.hypot(c.e - prev.e, c.n - prev.n)
        lengthM += d
        areaM2 += d * w
      }
      prev = c
      if (i % step === 0 || i === s.pts.length - 1) {
        const ll = frame.toLL(c)
        pts.push([+ll.lat.toFixed(7), +ll.lng.toFixed(7)])
      }
    })
    if (pts.length) lines.push({ boom: s.boom, pts })
  }
  return { passes: job.strips.length, lengthM: Math.round(lengthM), areaM2Approx: Math.round(areaM2), lines }
}

// --- operations: one spray row per timing ----------------------------------

export function operationRows(trialId: string, ts: TrialState, doc?: Pick<TrialDoc, 'timingKeys'>, asApplied: Record<string, AsApplied | null> = {}): unknown[] {
  const rows: unknown[] = []
  for (const [timing, run] of Object.entries(sprayRuns(ts, doc))) {
    const aa = asApplied[timing]
    rows.push({
      id: stableId(trialId, 'op', 'spray', timing),
      trial_id: trialId,
      kind: 'spray',
      timing,
      detail: {
        mixed: Object.keys(run.mixDone).map(Number).sort((a, b) => a - b),
        sprayed: Object.keys(run.sprDone).map(Number).sort((a, b) => a - b),
        mixLog: run.mixDone,
        sprayLog: run.sprDone,
        ...(aa ? { asApplied: aa } : {}),
      },
      performed_at: new Date().toISOString(),
      conditions: run.conditions,
    })
  }
  return rows
}

// --- scores, with voids and office corrections honoured ----------------------

export interface ValueCorrection {
  plot: number
  measure: string
  assessment: number | null
  made_at: string
}

export interface ScoreRowOut {
  id: string
  trial_id: string
  assessment: number
  plot: number
  measure: string
  value: number | null
  note: string | null
  assessor: string | null
  recorded_at: string
}

/** Score rows for every round on the phone. Plant-level readings travel in
 * the note ("plants 20/25/45 — …"), the shape the transcript parser writes. */
export function scoreRows(trialId: string, ts: TrialState, doc: Pick<TrialDoc, 'plotLabels'> | undefined, assessor: string | null): ScoreRowOut[] {
  const plotOf = (pid: number | string) => officePlot(doc, pid)
  const roundSets: Array<[number, Record<number, Score>]> = [[ts.round ?? 1, ts.scores], ...Object.entries(ts.rounds ?? {}).map(([r, s]) => [Number(r), s] as [number, Record<number, Score>])]
  const out: ScoreRowOut[] = []
  for (const [assessment, scores] of roundSets)
    for (const [pid, sc] of Object.entries(scores)) {
      for (const [measure, value] of Object.entries(sc.v)) {
        const plants = sc.plants?.[measure]
        const note = [plants?.length ? `plants ${plants.join('/')}` : null, sc.note || null].filter(Boolean).join(' — ') || null
        out.push({
          id: stableId(trialId, assessment, plotOf(pid), measure),
          trial_id: trialId,
          assessment,
          plot: plotOf(pid),
          measure,
          value,
          note,
          assessor,
          recorded_at: new Date(sc.ts).toISOString(),
        })
      }
    }
  return out
}

/** A voided plot value: the score row goes to null (the plot stays on the
 * record) and a value correction carries the old value and the reason. A
 * void is spent once the plot is re-scored after it. */
export function voidRows(trialId: string, ts: TrialState, doc: Pick<TrialDoc, 'plotLabels'> | undefined, assessor: string | null): { scores: ScoreRowOut[]; corrections: unknown[] } {
  const plotOf = (pid: number | string) => officePlot(doc, pid)
  const scores: ScoreRowOut[] = []
  const corrections: unknown[] = []
  for (const v of ts.voids ?? []) {
    const live = (v.round === (ts.round ?? 1) ? ts.scores : ts.rounds?.[v.round])?.[v.pid]
    if (live && live.v[v.measure] !== undefined && live.ts > v.ts) continue
    const plot = plotOf(v.pid)
    const at = new Date(v.ts).toISOString()
    scores.push({
      id: stableId(trialId, v.round, plot, v.measure),
      trial_id: trialId,
      assessment: v.round,
      plot,
      measure: v.measure,
      value: null,
      note: `VOID — ${v.reason}`,
      assessor,
      recorded_at: at,
    })
    corrections.push({
      id: stableId(trialId, 'void', v.round, plot, v.measure, v.ts),
      trial_id: trialId,
      plot,
      kind: 'value',
      measure: v.measure,
      assessment: v.round,
      old_value: v.oldValue,
      new_value: null,
      reason: `Voided on the phone by ${v.by}: ${v.reason}`,
      made_by: assessor,
      made_at: at,
    })
  }
  return { scores, corrections }
}

/** Drop score rows the office has corrected since they were recorded: the
 * server trigger (migration 018) would keep the corrected value anyway, but
 * not sending them saves the write and keeps synced_at honest. A row that
 * carries the corrected value, or a newer field value, still goes. */
export function dropCorrected(rows: ScoreRowOut[], corrections: ValueCorrection[]): ScoreRowOut[] {
  if (!corrections.length) return rows
  const latest = new Map<string, string>()
  for (const c of corrections) {
    for (const key of [`${c.plot}|${c.measure}|${c.assessment ?? '*'}`]) {
      const cur = latest.get(key)
      if (!cur || c.made_at > cur) latest.set(key, c.made_at)
    }
  }
  return rows.filter((r) => {
    const at = latest.get(`${r.plot}|${r.measure}|${r.assessment}`) ?? latest.get(`${r.plot}|${r.measure}|*`)
    return !at || r.recorded_at > at
  })
}

// --- issues --------------------------------------------------------------------

export function issueRows(trialId: string, ts: TrialState, doc: Pick<TrialDoc, 'plotLabels'> | undefined, assessor: string | null): unknown[] {
  return ts.issues.map((i) => ({
    id: stableId(trialId, 'issue', i.id, i.pid),
    trial_id: trialId,
    plot: officePlot(doc, i.pid),
    kind: i.type,
    text: i.txt,
    status: i.status,
    fix: i.fix ?? null,
    correction: i.corr ?? null,
    detail: i.wb ? { applied: i.wb.applied, intended: i.wb.intended, when: i.when } : { when: i.when },
    raised_by: assessor,
    raised_at: issueTime(i.when),
    updated_at: new Date().toISOString(),
  }))
}

/** Issues carry a display time ("6 Aug · 09:41" or similar); the record
 * keeps the parsed instant when it parses and now otherwise. */
function issueTime(when: string): string {
  const t = Date.parse(when)
  return new Date(Number.isFinite(t) ? t : Date.now()).toISOString()
}

// --- the site record and the pegged corners ----------------------------------

/** Changes when the pinned corners move; null until the grid is pinned. */
export function pegKey(site: Pick<SiteInfo, 'pinned' | 'corners'>): string | null {
  if (!site.pinned || !site.corners) return null
  const { A, B } = site.corners
  return [A.lat, A.lng, B.lat, B.lng].map((n) => n.toFixed(7)).join(',')
}

const siteHasContent = (s: SiteInfo) => s.pinned || s.fert.length > 0 || !!s.notes || s.cooperator.length > 0 || s.paddock.length > 0

export function siteRecordRow(trialId: string, ts: Pick<TrialState, 'site'>, assessor: string | null): unknown | null {
  const s = ts.site
  if (!siteHasContent(s)) return null
  return {
    trial_id: trialId,
    cooperator: s.cooperator,
    paddock: s.paddock,
    fert: s.fert,
    notes: s.notes || null,
    corners: s.pinned && s.corners ? s.corners : null,
    bearing_deg: s.pinned ? s.bearingDeg ?? null : null,
    front_edge_m: s.pinned ? s.frontEdgeM ?? null : null,
    pinned: !!s.pinned,
    recorded_by: assessor,
    recorded_at: new Date().toISOString(),
  }
}

export interface PlotRowOut {
  trial_id: string
  plot: number
  row: number
  position: number
  kind: 'plot' | 'reserve'
  treatment: number | null
  rep: number | null
  geom: string
  planned: false
  confirmed_at: string
  source: 'pegged'
  updated_at: string
}

/** Plot polygons laid from the two pegged corners, as rows for public.plots:
 * the office map then shows the surveyed grid and marks the plots confirmed.
 * Null until the grid is pinned. */
export function peggedPlotRows(trialId: string, ts: Pick<TrialState, 'site'>, doc: TrialDoc): PlotRowOut[] | null {
  const s = ts.site
  if (!s.pinned || !s.corners) return null
  // the phone's grid cannot express a custom layout: the corners still travel
  // in the site record and the office lays the plots from them
  if (doc.customGeometry) return null
  const grid = gridFromCorners(s.corners.A, s.corners.B, doc)
  const now = new Date().toISOString()
  return grid.polygons.map((p) => {
    const cell = doc.cells[String(p.pid)]
    return {
      trial_id: trialId,
      plot: officePlot(doc, p.pid),
      row: rowOf(p.pid),
      position: posOf(p.pid),
      kind: cell === 'reserve' ? 'reserve' : 'plot',
      treatment: isTreatmentCell(cell) ? cell : null,
      rep: isTreatmentCell(cell) ? repOf(doc, p.pid) : null,
      geom: polygonWkt(p.corners as LatLng[]),
      planned: false,
      confirmed_at: now,
      source: 'pegged',
      updated_at: now,
    }
  })
}
