/**
 * Pull trials built in the office portal down to the phone. The phone stays
 * local-first: a pulled trial becomes an ordinary TrialDoc in IndexedDB
 * (keyed by its backend uuid, so field data syncs straight back to it), and
 * nothing here is needed to keep working offline. Pure mapping functions are
 * exported for test/pullTrials.test.ts.
 */
import { select } from '../../shared/supa'
import { pointsFromGeoJson, ringFromGeoJson } from '../../shared/geometry'
import type { LatLng, MeasureDef, MeasureLib, OfficeDocument, SiteFeature, StoredPlot, TrialDoc, Treatment } from '../store/types'

export interface OfficeTreatment {
  n: number
  name: string
  recipe: string | null
  b_spray: boolean
  components: {
    plots?: number[] | Record<string, number>
    plotsByRep?: Record<string, number>
    perBatchMl?: number[] | null
    perBatchUnit?: string[] | null
    extraPlots?: number[]
    [k: string]: unknown
  } | null
}

export interface OfficeAssessment {
  n: number
  timing: string | null
  measures: string[]
  blind: boolean
}

export interface OfficeTrial {
  id: string
  name: string
  season: number | null
  status: string
  trial_type: string | null
  crop: string | null
  variety: string | null
  sown_date: string | null
  aim: string | null
  design: {
    type?: string
    reps?: number
    blocking?: string
    /** Assessment walk order on the phone: 'row' walks along each rep band
     * (101, 102, 103 …), default serpentine by position. */
    walkOrder?: 'position' | 'row'
    grid?: { rows: number; positions: number }
    plot?: { widthM: number; lengthM: number; areaM2: number }
    reservePlots?: number[]
    marginalPlots?: number[]
    sparePlots?: number[]
    outPlots?: number[]
    notes?: string[]
    source?: string
    /** Species strips of a matrix trial, one per position. */
    species?: Array<{ n: number; crop: string; variety?: string | null; code?: string | null }>
    /** A layout the phone's standard grid cannot reproduce (rotated blocks, alleys). */
    blocksSpec?: Record<string, unknown> | null
  } | null
  spraying: {
    waterRateLPerHa?: number
    sprayVolumePerPlotMl?: number
    batchVolumeL?: number
    timings?: Record<string, { due?: string; applied?: string }>
  } | null
  sites: {
    property: string | null
    town: string | null
    paddock: string | null
    soil: string | null
    lat: number | null
    lng: number | null
    site_features?: OfficeSiteFeature[] | null
  } | null
  clients: { name: string; contact: { phone?: string } | null } | null
  treatments: OfficeTreatment[]
  assessments: OfficeAssessment[]
  documents?: OfficeDocumentRow[] | null
}

export interface OfficeSiteFeature {
  kind: string
  name: string | null
  geojson: { type: string; coordinates: unknown } | null
}

export interface OfficeDocumentRow {
  id: string
  kind: string
  filename: string
  storage_path: string
  created_at?: string
  parsed: { drive?: { url: string } } | null
}

export interface OfficeMeasure {
  key: string
  label: string
  unit: string | null
  group_key: string | null
  canonical: string | null
  decimals?: number | null
}

export interface OfficePlot {
  plot: number
  geojson: { type: string; coordinates: number[][][] } | null
}

const TRIAL_SELECT =
  'select=id,name,season,status,trial_type,crop,variety,sown_date,aim,design,spraying,' +
  'sites(property,town,paddock,soil,lat,lng,site_features(kind,name,geojson)),clients(name,contact),' +
  'treatments(n,name,recipe,b_spray,components),assessments(n,timing,measures,blind),' +
  'documents(id,kind,filename,storage_path,created_at,parsed)' +
  '&status=in.(approved,active)&order=season.desc,name.asc'

/** Approved and active trials in the org, with treatments and assessments. */
export function listOfficeTrials(token: string): Promise<OfficeTrial[] | null> {
  return select<OfficeTrial>('trials', TRIAL_SELECT, token)
}

export function loadOfficeMeasures(token: string): Promise<OfficeMeasure[] | null> {
  return select<OfficeMeasure>('measures', 'select=key,label,unit,group_key,canonical,decimals&active=is.true&order=label.asc', token)
}

export function loadOfficePlots(trialId: string, token: string): Promise<OfficePlot[] | null> {
  return select<OfficePlot>('plots', `select=plot,geojson&trial_id=eq.${trialId}&kind=in.(plot,strip)&order=plot.asc`, token)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (s: string) => UUID.test(s)

export function plotList(c: OfficeTreatment['components']): number[] {
  const p = c?.plots
  // plots sprayed as this treatment beyond the design (spare or out
  // positions brought in on spray day) are this treatment's plots too
  const extra = Array.isArray(c?.extraPlots) ? (c!.extraPlots as unknown[]).map(Number).filter((x) => Number.isFinite(x)) : []
  const base = Array.isArray(p) ? [...p].map(Number) : p && typeof p === 'object' ? Object.values(p).map(Number) : []
  return [...new Set([...base.filter((x) => Number.isFinite(x)), ...extra])].sort((a, b) => a - b)
}

/** The phone's measure library for this trial: the assessment plan's keys
 * first, then the rest of the shared library, grouped the way the Assess
 * screen tabs them (disease / weeds / crop). */
export function measureLibFor(t: OfficeTrial, lib: OfficeMeasure[]): MeasureLib {
  const planned = [...new Set(t.assessments.slice().sort((a, b) => a.n - b.n).flatMap((a) => a.measures ?? []))]
  const byKey = new Map(lib.map((m) => [m.key, m]))
  const def = (m: OfficeMeasure): MeasureDef => (m.decimals ? [m.key, m.label, m.unit ?? '', m.decimals] : [m.key, m.label, m.unit ?? ''])
  const grouped = (keys: string[]): MeasureLib => {
    const out: MeasureLib = { disease: [], weeds: [], crop: [], defaultActive: [] }
    for (const k of keys) {
      const m = byKey.get(k)
      if (!m) {
        out.crop.push([k, k, ''])
        continue
      }
      const d = def(m)
      if (m.group_key === 'disease') out.disease.push(d)
      else if (m.group_key === 'weed') out.weeds.push(d)
      else out.crop.push(d)
    }
    return out
  }
  const rest = lib.filter((m) => !m.canonical && !planned.includes(m.key)).map((m) => m.key)
  const out = grouped([...planned, ...rest])
  const first = t.assessments.slice().sort((a, b) => a.n - b.n)[0]
  out.defaultActive = (first?.measures ?? planned).slice(0, 4)
  if (!out.defaultActive.length) out.defaultActive = [out.disease[0]?.[0] ?? out.crop[0]?.[0] ?? out.weeds[0]?.[0] ?? 'phytotox']
  return out
}

/** Rep bands by row, from the treatments' rep→plot maps (builder trials)
 * or by assuming one rep per row block when there is no map. */
function repBandsFor(t: OfficeTrial, rows: number, reps: number): Record<string, number[]> {
  const bands: Record<string, Set<number>> = {}
  for (const tr of t.treatments) {
    const byRep = tr.components?.plotsByRep
    if (!byRep) continue
    for (const [rep, plot] of Object.entries(byRep)) (bands[rep] ??= new Set()).add(Math.floor(Number(plot) / 100))
  }
  if (Object.keys(bands).length) return Object.fromEntries(Object.entries(bands).map(([r, s]) => [r, [...s].sort((a, b) => a - b)]))
  if (reps > 0 && rows >= reps) {
    const per = Math.floor(rows / reps)
    const out: Record<string, number[]> = {}
    for (let r = 1; r <= reps; r++) out[String(r)] = Array.from({ length: per }, (_, i) => (r - 1) * per + i + 1)
    return out
  }
  return { '1': Array.from({ length: rows }, (_, i) => i + 1) }
}

/** Office plots numbered 1..99 (plot = strip number, no rep × 100 + position
 * rule) are laid along the front edge as row 1: phone id 100 + plot. */
export function isStripNumbered(plots: number[]): boolean {
  return plots.length > 0 && plots.every((p) => p >= 1 && p < 100)
}

/** Build the phone's TrialDoc from an office trial row. */
export function trialDocFromOffice(t: OfficeTrial, lib: OfficeMeasure[]): TrialDoc {
  const officePlots = t.treatments.flatMap((tr) => plotList(tr.components))
  const strips = isStripNumbered(officePlots)
  const pidOf = (p: number) => (strips ? 100 + p : p)
  const treatments: Treatment[] = t.treatments
    .slice()
    .sort((a, b) => a.n - b.n)
    .map((tr) => ({
      n: tr.n,
      name: tr.name,
      recipe: tr.recipe ?? '',
      bSpray: tr.b_spray,
      plots: plotList(tr.components).map(pidOf),
      ...(Array.isArray(tr.components?.perBatchMl) ? { perBatchMl: tr.components!.perBatchMl as number[] } : {}),
      ...(Array.isArray(tr.components?.perBatchUnit) ? { perBatchUnit: tr.components!.perBatchUnit as string[] } : {}),
    }))
  const allPlots = treatments.flatMap((x) => x.plots)
  const d = t.design ?? {}
  const rows = strips ? 1 : d.grid?.rows ?? Math.max(1, ...allPlots.map((p) => Math.floor(p / 100)))
  const positions = strips ? Math.max(...officePlots) : d.grid?.positions ?? Math.max(1, ...allPlots.map((p) => p % 100))
  const plot = d.plot ?? { widthM: 2, lengthM: 12, areaM2: 24 }
  const reps = d.reps ?? Math.max(1, ...treatments.map((x) => x.plots.length))
  const cells: TrialDoc['cells'] = {}
  for (const tr of treatments) for (const p of tr.plots) cells[String(p)] = tr.n
  for (const p of d.reservePlots ?? []) cells[String(pidOf(p))] ??= 'reserve'
  for (const p of d.sparePlots ?? []) cells[String(pidOf(p))] ??= 'spare'
  for (const p of d.outPlots ?? []) cells[String(pidOf(p))] ??= 'out'
  const plotLabels: Record<string, number> = {}
  if (strips) for (const p of officePlots) plotLabels[String(pidOf(p))] = p
  const s = t.spraying ?? {}
  const waterRateLPerHa = s.waterRateLPerHa ?? 100
  const sprayVolumePerPlotMl = s.sprayVolumePerPlotMl ?? Math.round((waterRateLPerHa * plot.areaM2) / 10)
  const batchVolumeL = s.batchVolumeL ?? Math.round(sprayVolumePerPlotMl * reps * 1.3) / 1000
  const tm = s.timings ?? {}
  const timing = (k: string) => ({ ...(tm[k]?.due ? { due: tm[k].due } : {}), ...(tm[k]?.applied ? { sprayed: tm[k].applied } : {}) })
  return {
    id: t.id,
    trial: {
      name: t.name,
      org: 'AGnVET Services',
      season: t.season ?? new Date().getFullYear(),
      design: d.type ?? 'RCBD',
      reps,
      blocking: 'row',
      ...(d.walkOrder === 'row' ? { walk: 'row' as const } : {}),
      grid: { rows, positions },
      repBands: repBandsFor(t, rows, reps),
      plot,
      waterRateLPerHa,
      sprayVolumePerPlotMl,
      batchVolumeL,
      timings: { A: timing('A'), B: timing('B') },
      sourceDocument: d.source ?? 'Office portal',
    },
    ...(Object.keys(tm).length ? { timingKeys: timingKeysOf(tm) } : {}),
    ...(d.blocksSpec ? { customGeometry: true } : {}),
    ...(timingRepsOf(d.blocksSpec, tm) ? { timingReps: timingRepsOf(d.blocksSpec, tm)! } : {}),
    ...(t.documents?.length ? { documents: officeDocuments(t.documents) } : {}),
    ...(t.sites?.site_features?.length ? { siteFeatures: siteFeaturesFrom(t.sites.site_features) } : {}),
    treatments,
    cells,
    marginalPlots: (d.marginalPlots ?? []).map(pidOf),
    plotIdRule: strips ? 'plot = strip number (office plots 1–99 laid along the front edge)' : 'plot = rep × 100 + position',
    walkOrders: {
      assessment: strips
        ? 'Along the front edge in strip order.'
        : d.walkOrder === 'row'
          ? 'Serpentine by row: row 1 pos 1→n (101, 102, 103 …), row 2 pos n→1, … treatment plots only.'
          : 'Serpentine by position: pos 1 rows 1→n, pos 2 rows n→1, … treatment plots only.',
      fieldDay: d.type === 'Demo' || strips ? 'Walk the single row in treatment order.' : 'Rep 1 display walk across the front rows.',
    },
    ...(strips ? { plotLabels } : {}),
    ...(d.species?.length
      ? {
          positionLabels: Object.fromEntries(d.species.map((s) => [String(s.n), s.crop])),
          // a code from the office, else the crop's initials (Oats imi → OI)
          positionCodes: Object.fromEntries(d.species.map((s) => [String(s.n), s.code || s.crop.split(/[\s/]+/).map((w) => w[0]).join('').toUpperCase().slice(0, 3)])),
        }
      : {}),
    measures: measureLibFor(t, lib),
    notes: [...(t.aim ? [`Aim: ${t.aim}`] : []), ...(d.notes ?? [])],
    assessments: t.assessments
      .slice()
      .sort((a, b) => a.n - b.n)
      .map((a) => ({ n: a.n, timing: a.timing ?? '', measures: a.measures ?? [], blind: !!a.blind })),
  }
}

/** Spray timings in plan order: letters first (A, B, C …), then the rest as
 * the office named them. A is always there so the first spray has a home. */
export function timingKeysOf(tm: Record<string, unknown>): string[] {
  const keys = Object.keys(tm)
  const letters = keys.filter((k) => /^[A-Z]$/.test(k)).sort()
  const rest = keys.filter((k) => !/^[A-Z]$/.test(k))
  const out = [...letters, ...rest]
  return out.includes('A') ? out : ['A', ...out]
}

/** Which reps each spray timing covers, when the office layout names blocks
 * by timing letter (blocksSpec.A.reps, blocksSpec.B.reps). Null when the
 * layout has no per-timing blocks. */
export function timingRepsOf(blocks: Record<string, unknown> | null | undefined, timings: Record<string, unknown>): Record<string, number[]> | null {
  if (!blocks) return null
  const out: Record<string, number[]> = {}
  for (const k of Object.keys(timings)) {
    const b = blocks[k] as { reps?: unknown } | undefined
    if (b && Array.isArray(b.reps) && b.reps.every((r) => typeof r === 'number')) out[k] = b.reps as number[]
  }
  return Object.keys(out).length ? out : null
}

/** Where a filed document opens: Drive files by their link, anything else
 * only from the portal (the phone has no bucket reader). */
export function officeDocuments(rows: OfficeDocumentRow[]): OfficeDocument[] {
  return rows
    .slice()
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
    .map((d) => {
      let url: string | null = d.parsed?.drive?.url ?? null
      if (!url && d.storage_path.startsWith('gdrive:')) {
        const id = d.storage_path.slice(7)
        url = d.filename.endsWith('(folder)') ? `https://drive.google.com/drive/folders/${id}` : `https://drive.google.com/file/d/${id}/view`
      }
      return { id: d.id, kind: d.kind, filename: d.filename, url }
    })
}

/** Site features (buffers, gates, power lines, hazards) as plain points. */
export function siteFeaturesFrom(rows: OfficeSiteFeature[]): SiteFeature[] {
  const out: SiteFeature[] = []
  for (const r of rows) {
    const g = r.geojson
    if (!g) continue
    const shape: SiteFeature['shape'] = g.type === 'Polygon' ? 'polygon' : g.type === 'LineString' ? 'line' : 'point'
    const points = shape === 'polygon' ? ringFromGeoJson(g as { type: string; coordinates: number[][][] }) : pointsFromGeoJson(g)
    if (!points.length) continue
    out.push({ kind: r.kind, name: r.name, shape, points })
  }
  return out
}

/** Site facts for the phone's Site screen, from the office record. */
export function siteInfoFromOffice(t: OfficeTrial): { cooperator: [string, string][]; paddock: [string, string][]; notes: string } {
  const s = t.sites
  const prop = [s?.property, s?.town && s.town !== s.property ? s.town : null].filter(Boolean).join(', ')
  return {
    cooperator: [
      ['Grower', t.clients?.name ?? '—'],
      ['Property', prop || '—'],
      ['Phone', t.clients?.contact?.phone ?? '—'],
      ['Agronomist', 'A. Rolfe — AGnVET'],
    ],
    paddock: [
      ['Crop / variety', [t.crop, t.variety].filter(Boolean).join(' · ') || '—'],
      ['Sown', t.sown_date ?? '—'],
      ['Paddock', s?.paddock ?? '—'],
      ['Soil', s?.soil ?? '—'],
    ],
    notes: t.aim ?? '',
  }
}

/** Stored plot polygons (from the office site planner) as the phone's shape. */
export function storedPlotsFrom(rows: OfficePlot[], doc?: Pick<TrialDoc, 'plotLabels'>): StoredPlot[] {
  const byOffice = new Map(Object.entries(doc?.plotLabels ?? {}).map(([pid, plot]) => [plot, Number(pid)]))
  const out: StoredPlot[] = []
  for (const r of rows) {
    const ring = ringFromGeoJson(r.geojson)
    if (ring.length < 4) continue
    const corners: LatLng[] = ring.slice(0, 4).map((p) => ({ lat: p.lat, lng: p.lng }))
    const centre = { lat: corners.reduce((a, c) => a + c.lat, 0) / 4, lng: corners.reduce((a, c) => a + c.lng, 0) / 4 }
    out.push({ pid: byOffice.get(r.plot) ?? r.plot, corners, centre })
  }
  return out
}

/** Office trials the phone already holds, rebuilt from the current office
 * design. Sync calls this so a layout change in the office (species codes,
 * a re-ordered matrix, an added measure) reaches every phone without anyone
 * re-pulling the trial by hand. Scores, photos and surveyed corners live in
 * trialState and are never touched — only the TrialDoc is swapped. */
export function refreshedOfficeDocs(local: Record<string, TrialDoc>, office: OfficeTrial[], lib: OfficeMeasure[]): TrialDoc[] {
  const out: TrialDoc[] = []
  for (const t of office) if (local[t.id] && isUuid(t.id)) out.push(trialDocFromOffice(t, lib))
  return out
}

