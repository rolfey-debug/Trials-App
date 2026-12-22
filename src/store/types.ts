/** Entities per the handoff spec (docs/handoff/HANDOFF.md — State Management). */

export type CellKind = number | 'out' | 'skip' | 'spare' | 'reserve'
export type Role = 'admin' | 'team' | 'grower' | 'rep'
export type Screen =
  | 'login'
  | 'home'
  | 'account'
  | 'assess'
  | 'map'
  | 'spray'
  | 'add'
  | 'setup'
  | 'site'
  | 'photos'
  | 'storage'
  | 'team'
  | 'reports'
  | 'walk'
  | 'guide'
  | 'base'

export interface Treatment {
  n: number
  name: string
  recipe: string
  perBatchMl?: number[]
  /** Unit per perBatchMl entry when not mL: 'g' for a dry adjuvant or
   * granule weighed straight in, 'mL stock' for a granule measured as stock
   * solution. Same order as perBatchMl. */
  perBatchUnit?: string[]
  bSpray: boolean
  plots: number[]
}

/** Optional 4th element: decimal places the keypad enters as fixed point
 * (bucket weight 2, grain moisture 1). LAI is always 1. */
export type MeasureDef = [key: string, label: string, unit: string, decimals?: number]

export interface MeasureLib {
  disease: MeasureDef[]
  weeds: MeasureDef[]
  crop: MeasureDef[]
  defaultActive: string[]
}

/** Static trial definition — the shape of fixtures/matong-trial.json plus an id. */
export interface TrialDoc {
  id: string
  trial: {
    name: string
    org: string
    season: number
    design: string
    reps: number
    /** How reps block onto the grid: by position bands (default) or row bands. */
    blocking?: 'position' | 'row'
    /** Assessment walk: serpentine by position (default, across the rep rows
     * one position at a time) or by row (along each rep band: 101, 102, 103 …
     * then back along the next). The office sets it per trial. */
    walk?: 'position' | 'row'
    grid: { rows: number; positions: number }
    repBands: Record<string, number[]>
    plot: { widthM: number; lengthM: number; areaM2: number }
    waterRateLPerHa: number
    sprayVolumePerPlotMl: number
    batchVolumeL: number
    timings: { A: { sprayed?: string; due?: string }; B: { sprayed?: string; due?: string } }
    sourceDocument: string
  }
  treatments: Treatment[]
  cells: Record<string, CellKind>
  marginalPlots: number[]
  reserveRule?: string
  plotIdRule?: string
  walkOrders: { assessment: string; fieldDay: string }
  measures: MeasureLib
  conditionsRecordA?: Record<string, string | number>
  /** Operational notes carried from the source workbook (mixing caveats etc.). */
  notes?: string[]
  /** The assessment plan from the office: timing and measures per round. */
  assessments?: Array<{ n: number; timing: string; measures: string[]; blind?: boolean }>
  /** Office plot number per phone plot id, for trials whose office plots are
   * not numbered rep × 100 + position (strip demos where plot = strip number).
   * The phone keeps its own ids for the grid; screens show these and sync
   * writes them, so the office never sees a renumbered plot. */
  plotLabels?: Record<string, number>
  /** What each position across the grid is, for a species x herbicide matrix:
   * position → species name, shown beside the plot number on screens. */
  positionLabels?: Record<string, string>
  /** Short code per position for the map cells (W, KBO, LUP …). */
  positionCodes?: Record<string, string>
  /** Spray timings the office planned (A, B, …); A and B when unset. */
  timingKeys?: string[]
  /** The office record describes a layout the phone's standard grid cannot
   * reproduce (rotated blocks, alleys): the phone then locates against the
   * office-placed plots and leaves plot placement to the office. */
  customGeometry?: boolean
  /** Reps each spray timing covers when the blocks are sprayed on different
   * days (A: [1,2,3], B: [4,5,6]); a timing not listed covers every rep. */
  timingReps?: Record<string, number[]>
  /** Documents the office filed against the trial, newest first. */
  documents?: OfficeDocument[]
  /** Site features from the office planner: buffers, gates, hazards. */
  siteFeatures?: SiteFeature[]
}

export interface Score {
  v: Record<string, number>
  note?: string
  photoIds: string[]
  ts: number
  by: string
  /** Per-measure plant-level readings; v[measure] holds their mean on save
   * and the readings themselves travel in the synced note ("plants 20/25/45"). */
  plants?: Record<string, number[]>
}

export interface Issue {
  id: number
  pid: number
  type: string
  txt: string
  when: string
  status: 'open' | 'fixed'
  fix?: string
  corr?: string
  /** wrong-bottle metadata: enables the relabel / exclude fix actions */
  wb?: { applied: number; intended: number }
}

export interface PhotoMeta {
  id: string
  pid: number
  trt: number
  date: string
  flagged: boolean
  /** true when a real captured blob exists in IndexedDB under this id */
  stored: boolean
  /** true once the blob has landed in the org's storage bucket */
  uploaded?: boolean
  sizeKB?: number
  lat?: number
  lng?: number
}

export interface LatLng {
  lat: number
  lng: number
}

export interface Corner extends LatLng {
  accuracy: number
}

/** A plot footprint placed in the office site planner (migration 007). */
export interface StoredPlot {
  pid: number
  corners: LatLng[] // 4 corners, front-left first, clockwise
  centre: LatLng
}

/** A spray run on one timing: what was mixed and sprayed, and the conditions
 * record. Timing A lives in TrialState's legacy mixDone/sprDone/conditions
 * fields; later timings sit in TrialState.sprayRuns (lib/syncRows). */
export interface SprayRun {
  mixDone: Record<number, string>
  sprDone: Record<number, string>
  conditions: Record<string, string>
}

/** A plot value taken off the record on the phone: the score row keeps the
 * plot, the value goes to null and a correction carries the old value and
 * the reason. Nothing is deleted. */
export interface VoidRecord {
  pid: number
  measure: string
  round: number
  oldValue: number
  reason: string
  ts: number
  by: string
}

/** A document the office filed against the trial (protocol, plan, report). */
export interface OfficeDocument {
  id: string
  kind: string
  filename: string
  url: string | null
}

/** Something on the site map that is not a plot: buffer, gate, power line … */
export interface SiteFeature {
  kind: string
  name: string | null
  shape: 'point' | 'line' | 'polygon'
  points: LatLng[]
}

export interface SiteInfo {
  cooperator: [string, string][]
  paddock: [string, string][]
  fert: { t: string; s: string; d: string }[]
  notes: string
  corners?: { A: Corner; B: Corner }
  bearingDeg?: number
  frontEdgeM?: number
  pinned: boolean
  /** Plot polygons pulled from the office; used for GPS locating until the
   * corners are marked on the ground, which then takes over. */
  storedPlots?: StoredPlot[]
  storedAt?: string
  /** Corners as last pushed to the office (lib/syncRows.pegKey); the pegged
   * plot polygons only travel again when the corners move. */
  pegsPushedKey?: string
}

export interface Invite {
  role: Role
  email: string
  ts: number
}

export interface Person {
  ini: string
  n: string
  s: string
  chip: 'ADMIN' | 'TEAM' | 'GROWER' | 'LIMITED'
}

/** Per-trial mutable state. `scores` is the round being scored now;
 * finished rounds sit in `rounds` keyed by their number and sync under it. */
export interface TrialState {
  scores: Record<number, Score>
  round?: number
  rounds?: Record<number, Record<number, Score>>
  activeMeasures: string[]
  assessIdx: number
  assessField: string
  blind: boolean
  issues: Issue[]
  relabel: Record<number, number>
  excluded: number[]
  mixDone: Record<number, string>
  sprDone: Record<number, string>
  conditions: Record<string, string>
  /** Spray runs for timings after A, keyed by timing letter (B, C …). */
  sprayRuns?: Record<string, SprayRun>
  /** The timing the Spray screen is showing. */
  sprayTiming?: string
  voids?: VoidRecord[]
  walkI: number
  photos: PhotoMeta[]
  site: SiteInfo
}

export interface SyncItem {
  id: number
  kind: 'assessment' | 'photo' | 'issue' | 'trial' | 'site' | 'settings' | 'spray'
  label: string
  ts: number
  synced: boolean
}

export interface TrialStub {
  name: string
  sub: string
  chip: string
  chipKind: 'green' | 'grey'
}

export interface AppState {
  schema: 1
  screen: Screen
  sprayTab: 'mix' | 'order' | 'rec' | 'issues'
  session: { email: string | null; name: string; role: Role }
  activeTrialId: string
  trials: Record<string, TrialDoc>
  trialState: Record<string, TrialState>
  otherTrials: TrialStub[]
  people: Person[]
  invites: Invite[]
  rules: { wifi: boolean; offline: boolean; backup: boolean }
  repBlind: boolean
  photoFilter: 'all' | 'flag'
  syncQueue: SyncItem[]
  lastSyncTs: number | null
}
