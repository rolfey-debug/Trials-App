/** Results — the live field data, explorable: treatment means, a plot heat
 * map, a measure-vs-measure scatter, and per-plot detail with photos. Reads
 * the real backend under RLS; everything renders from scores + treatments. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { addOperation, correctScore, documentUrl, openStoredDocument, loadCalibrations, loadDocuments, loadIssues, loadLiveTrials, loadMeasureLibrary, loadOperations, loadScores, loadSiteRecord, loadSiteWeather, loadSoilTests, loadTreatments, loadTrialPhotos, photoObjectUrl, portalToken, refreshWeather, requestRecheck, type Calibration, type DocumentRow, type FieldIssueRow, type FieldSiteRecord, type LiveTrial, type MeasureDef, type NewOperation, type OperationRow, type PhotoRow, type ScoreRow, type SoilTestRow, type TreatmentRow, type WeatherDay } from '../lib/db'
import { MONO, useApp } from '../state'
import { applyCalibrations, loadFixture, seasonSummary } from '../lib/pheno'
import type { SiteWeather } from '../../../shared/phenology/engine'
import { exportResults } from '../lib/exportXlsx'
import YieldImport from './YieldImport'
import { rcbdAnova, type Anova } from '../lib/stats'

const GREEN = '#007749'
const INK = '#141414'
const GREY = '#8A8C8A'
const HAIR = '#E4E4E6'

/** Friendly labels for measure keys that come up from the field app. */
const MEASURE_LABEL: Record<string, string> = {
  dmg_f: 'Leaf damage F %',
  dmg_f1: 'Leaf damage F-1 %',
  pgreen: 'Photo green cover %',
  lai: 'Leaf area index',
  rust: 'Stripe rust %',
  lrust: 'Leaf rust %',
  sept: 'Septoria %',
  phy: 'Phytotox %',
  sept_a1: 'Septoria LAI % · A1 3 Sep',
  rust_a1: 'Rust % · A1 3 Sep',
  vigour: 'Vigour 0–10',
  phytotox: 'Phytotox %',
  ryegrass_m2: 'Ryegrass /m²',
  ryegrass_q1: 'Ryegrass quadrat 1 (0.1 m²)',
  ryegrass_q2: 'Ryegrass quadrat 2 (0.1 m²)',
  plants_m2: 'Crop plants /m²',
  lai_flag: 'Disease LAI % · flag',
  lai_f1: 'Disease LAI % · F-1',
  lai_f2: 'Disease LAI % · F-2',
  lai_plot: 'Disease LAI % · plot',
  sept_lai: 'Septoria LAI %',
  sept_plot: 'Septoria % plot',
  yls_lai: 'Yellow leaf spot LAI %',
  yls_plot: 'Yellow leaf spot % plot',
  rust_lai: 'Stripe rust LAI %',
  rust_plot: 'Stripe rust % plot',
  scald_lai: 'Scald LAI %',
  scald_plot: 'Scald % plot',
  nfnb_lai: 'Net form net blotch LAI %',
  nfnb_plot: 'Net form net blotch % plot',
  sfnb_lai: 'Spot form net blotch LAI %',
  sfnb_plot: 'Spot form net blotch % plot',
  pm_lai: 'Powdery mildew LAI %',
  pm_plot: 'Powdery mildew % plot',
  other_lai: 'Other disease LAI %',
  other_plot: 'Other disease % plot',
  cropsafe: 'Crop safety 0–10',
  control_pct: 'Weed control %',
  ctrl_hairy_panic: 'Control % · hairy panic',
  ctrl_red_grass: 'Control % · red grass',
  ctrl_broadleaf: 'Control % · broadleaf',
  ctrl_clover: 'Control % · clover',
  ctrl_erodium: 'Control % · erodium',
  ctrl_sln: 'Control % · silverleaf nightshade',
  ctrl_windmill: 'Control % · windmill grass',
  biomass_pct: 'Crop biomass % of untreated',
  weed_ctrl_pct: 'Weed control %',
  weeds_m2: 'Weeds /m²',
  plant_count: 'Plants /m row',
  plants_q1: 'Plants · quadrat 1',
  plants_q2: 'Plants · quadrat 2',
  plant_count_col: 'Plant count · column',
  plants_m_row: 'Plants /m row',
  vigour_1_5: 'Vigour 1–5',
  dm_kg_ha: 'Dry matter kg/ha',
  dm_probe_kg_ha: 'Probe dry matter kg/ha',
  dm_pct: 'Dry matter %',
  dm_grazed_kg_ha: 'DM kg/ha · grazed',
  dm_ungrazed_kg_ha: 'DM kg/ha · ungrazed',
  dm_graze1_kg_ha: 'DM kg/ha · 1st graze',
  dm_graze2_kg_ha: 'DM kg/ha · 2nd graze',
  pod_count: 'Pods per plant',
  blackleg_uci_plants: 'Blackleg UCI · plants affected',
  blackleg_uci_pct: 'Blackleg UCI %',
}
/** The shared assessment library (measures + EPPO-coded targets), filled from
 * Postgres once a session is open. The static maps above stay as the
 * fallback for keys the library does not know yet, and for offline reloads. */
const LIBRARY = new Map<string, MeasureDef>()
const label = (k: string) => LIBRARY.get(k)?.label ?? MEASURE_LABEL[k] ?? k
const higherBetter = (k: string) => LIBRARY.get(k)?.higher_better ?? HIGH_BETTER.has(k)

/** Measures where a higher value is the better result. */
const HIGH_BETTER = new Set([
  'pgreen', 'ndvi', 'vigour', 'plants_m2', 'vigour_1_5', 'cropsafe',
  'control_pct', 'ctrl_hairy_panic', 'ctrl_red_grass', 'ctrl_broadleaf', 'ctrl_clover',
  'ctrl_erodium', 'ctrl_sln', 'ctrl_windmill', 'biomass_pct', 'weed_ctrl_pct',
  'plant_count', 'plants_q1', 'plants_q2', 'plants_m_row',
  'dm_kg_ha', 'dm_probe_kg_ha', 'dm_grazed_kg_ha', 'dm_ungrazed_kg_ha', 'dm_graze1_kg_ha', 'dm_graze2_kg_ha',
  'pod_count',
])

/** One-line hover summary of a spray rig's stored details. */
function equipSummary(d: { boomWidthM?: number; waterRateLPerHa?: number; nozzles?: string; pressureBar?: number | null; notes?: string } | null): string {
  if (!d) return ''
  return [d.boomWidthM && `${d.boomWidthM} m boom`, d.waterRateLPerHa && `${d.waterRateLPerHa} L/ha`, d.nozzles && `nozzles: ${d.nozzles}`, d.pressureBar && `${d.pressureBar} bar`, d.notes]
    .filter(Boolean)
    .join(' · ')
}

/** Sequential single-hue ramps (light→dark, lightness-monotonic). Damage
 * reads in the burnt hue, canopy/greenness in the field green. */
export function rampColor(key: string, t: number): string {
  const stops: [number, number, number][] = /pgreen|lai|bio/.test(key)
    ? [[227, 241, 234], [0, 81, 47]]
    : [[251, 234, 227], [126, 36, 6]]
  const [a, b] = stops
  const mix = (i: number) => Math.round(a[i] + (b[i] - a[i]) * t)
  return `rgb(${mix(0)},${mix(1)},${mix(2)})`
}

function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length
  if (n < 3) return null
  const mx = xs.reduce((s, v) => s + v, 0) / n
  const my = ys.reduce((s, v) => s + v, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my)
    sxx += (xs[i] - mx) ** 2
    syy += (ys[i] - my) ** 2
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null
}

const card: React.CSSProperties = { background: '#fff', border: `1px solid ${HAIR}`, borderRadius: 12, padding: '14px 16px' }
const eyebrow: React.CSSProperties = { fontSize: 10, fontWeight: 800, letterSpacing: '.12em', color: GREY, marginBottom: 8 }

interface Tip {
  x: number
  y: number
  lines: string[]
}

export default function Results() {
  const { s: app, pickTrial } = useApp()
  const [trials, setTrials] = useState<LiveTrial[] | null>(null)
  const [trialId, setTrialIdLocal] = useState<string | null>(null)
  /** The selected trial is shared with the other screens. */
  const setTrialId = (id: string | null, list: LiveTrial[] | null = trials) => {
    setTrialIdLocal(id)
    const t = list?.find((x) => x.id === id)
    if (t) pickTrial({ id: t.id, name: t.name })
  }
  const [allScores, setScores] = useState<ScoreRow[]>([])
  const [round, setRound] = useState<number | null>(null)
  const [trts, setTrts] = useState<TreatmentRow[]>([])
  const [photos, setPhotos] = useState<PhotoRow[]>([])
  const [ops, setOps] = useState<OperationRow[]>([])
  const [docs, setDocs] = useState<DocumentRow[]>([])
  const [libRev, setLibRev] = useState(0)
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({})
  const [weather, setWeather] = useState<WeatherDay[]>([])
  const [fixture, setFixture] = useState<SiteWeather | null>(null)
  const [soil, setSoil] = useState<SoilTestRow[]>([])
  const [cals, setCals] = useState<Calibration[]>([])
  const [wxBusy, setWxBusy] = useState(false)
  const [detOpen, setDetOpen] = useState(false)
  const [measure, setMeasure] = useState('dmg_f1')
  const [sort, setSort] = useState<{ m: string; rev: boolean } | null>(null)
  const [xM, setXM] = useState('pgreen')
  const [yM, setYM] = useState('dmg_f1')
  const [selPlot, setSelPlot] = useState<number | null>(null)
  const [selTrt, setSelTrt] = useState<number | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [bigPhoto, setBigPhoto] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ measure: string; val: string; reason: string; busy: boolean } | null>(null)
  const [recheck, setRecheck] = useState<{ measure: string; reason: string; busy: boolean } | null>(null)
  const [issues, setIssues] = useState<FieldIssueRow[]>([])
  const [siteRec, setSiteRec] = useState<FieldSiteRecord | null>(null)
  const [newOp, setNewOp] = useState<NewOperation | null>(null)
  const [opBusy, setOpBusy] = useState(false)
  const [state, setState] = useState<'loading' | 'ready' | 'signedout'>('loading')
  const [loadErr, setLoadErr] = useState('')
  const urlsRef = useRef<string[]>([])
  /** Assessment rounds present for this trial; the screen shows one round at a
   * time (latest by default) so a measure scored twice never mixes rounds. */
  const rounds = useMemo(() => [...new Set(allScores.map((s) => s.assessment))].sort((a, b) => a - b), [allScores])
  const curRound = round !== null && rounds.includes(round) ? round : rounds[rounds.length - 1] ?? null
  const scores = useMemo(() => allScores.filter((s) => s.assessment === curRound), [allScores, curRound])
  const roundDates = useMemo(() => {
    const m = new Map<number, string>()
    for (const s of allScores) if (!m.has(s.assessment) || s.recorded_at < m.get(s.assessment)!) m.set(s.assessment, s.recorded_at)
    return m
  }, [allScores])

  useEffect(() => {
    void (async () => {
      const token = await portalToken()
      if (!token) {
        setState('signedout')
        return
      }
      const [t, lib] = await Promise.all([loadLiveTrials(token), loadMeasureLibrary(token)])
      if (lib) {
        for (const m of lib) LIBRARY.set(m.key, m)
        setLibRev((r) => r + 1)
      }
      if (t) {
        setTrials(t)
        const first = t.find((x) => x.id === app.trialId) ?? t.find((x) => x.scores > 0) ?? t[0]
        if (first) setTrialIdLocal(first.id)
        else setState('ready')
      } else {
        setLoadErr('Could not load the trials — check the connection and reload.')
        setState('ready')
      }
    })()
  }, [])

  useEffect(() => {
    if (!trialId) return
    setSelPlot(null)
    setSelTrt(null)
    setRound(null)
    setSort(null)
    setThumbs({})
    urlsRef.current.forEach((u) => URL.revokeObjectURL(u))
    urlsRef.current = []
    void (async () => {
      setState('loading')
      const token = await portalToken()
      if (!token) {
        setState('signedout')
        return
      }
      const [sc, tr, ph, op, dc, is, sr] = await Promise.all([loadScores(trialId, token), loadTreatments(trialId, token), loadTrialPhotos(trialId, token), loadOperations(trialId, token), loadDocuments(trialId, token), loadIssues(trialId, token), loadSiteRecord(trialId, token)])
      setScores(sc ?? [])
      setTrts(tr ?? [])
      setPhotos(ph ?? [])
      setOps(op ?? [])
      setDocs(dc ?? [])
      setIssues(is ?? [])
      setSiteRec(sr)
      setOpenFolders({})
      setState('ready')
    })()
  }, [trialId])

  // site weather + soil + calibrations follow the selected trial's site
  useEffect(() => {
    const t = trials?.find((x) => x.id === trialId)
    if (!t?.site_id) {
      setWeather([])
      setSoil([])
      return
    }
    const siteId = t.site_id
    void (async () => {
      const token = await portalToken()
      if (!token) return
      const [w, s, c, fx] = await Promise.all([loadSiteWeather(siteId, token), loadSoilTests(siteId, token), loadCalibrations(token), loadFixture(siteId)])
      setWeather(w ?? [])
      setSoil(s ?? [])
      setCals(c ?? [])
      setFixture(fx)
      if (c) applyCalibrations(c)
    })()
  }, [trialId, trials])

  // ---- derived shape ------------------------------------------------------
  const measures = useMemo(() => [...new Set(scores.map((s) => s.measure))].sort(), [scores])
  // a trial without the remembered measure opens on one it has
  useEffect(() => {
    if (!measures.length) return
    if (!measures.includes(measure)) setMeasure(measures[0])
    if (!measures.includes(xM) || !measures.includes(yM)) {
      setXM(measures[0])
      setYM(measures[1] ?? measures[0])
    }
  }, [measures]) // eslint-disable-line react-hooks/exhaustive-deps
  const byPlot = useMemo(() => {
    const m = new Map<number, Record<string, number>>()
    const notes = new Map<number, string[]>()
    for (const s of scores) {
      const v = m.get(s.plot) ?? {}
      v[s.measure] = Number(s.value)
      m.set(s.plot, v)
      if (s.note) {
        const l = notes.get(s.plot) ?? []
        l.push(`${label(s.measure)}: ${s.note}`)
        notes.set(s.plot, l)
      }
    }
    return { values: m, notes }
  }, [scores])
  const trtOf = useMemo(() => {
    const m = new Map<number, TreatmentRow>()
    for (const t of trts) for (const p of t.components?.plots ?? []) m.set(p, t)
    for (const t of trts) for (const p of ((t.components as { extraPlots?: number[] } | null)?.extraPlots ?? [])) if (!m.has(p)) m.set(p, t)
    return m
  }, [trts])
  const grid = useMemo(() => {
    const plots = [...byPlot.values.keys()]
    const rows = [...new Set(plots.map((p) => Math.floor(p / 100)))].sort((a, b) => a - b)
    const maxPos = Math.max(0, ...plots.map((p) => p % 100))
    return { rows, maxPos }
  }, [byPlot])

  const range = useMemo(() => {
    const vals = [...byPlot.values.values()].map((v) => v[measure]).filter((v) => v !== undefined)
    return vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : null
  }, [byPlot, measure])

  const meansRows = useMemo(() => {
    return trts
      .map((t) => {
        const plots = t.components?.plots ?? []
        const cells: Record<string, { mean: number; sd: number | null; vals: Array<[number, number]> } | null> = {}
        for (const m of measures) {
          const vals = plots.map((p) => [p, byPlot.values.get(p)?.[m]] as [number, number | undefined]).filter((x): x is [number, number] => x[1] !== undefined)
          if (!vals.length) {
            cells[m] = null
            continue
          }
          const mean = vals.reduce((a, [, v]) => a + v, 0) / vals.length
          const sd = vals.length > 1 ? Math.sqrt(vals.reduce((a, [, v]) => a + (v - mean) ** 2, 0) / (vals.length - 1)) : null
          cells[m] = { mean, sd, vals }
        }
        return { t, cells, plots }
      })
      .sort((a, b) => a.t.n - b.t.n)
  }, [trts, measures, byPlot])

  /** Rows in display order: by Trt by default; best-first on the sorted
   * measure (lower wins for damage, higher for green cover), with ranks. */
  const sortedMeans = useMemo(() => {
    if (!sort) return { rows: meansRows, rank: null as Map<number, number> | null }
    const m = sort.m
    const dir = higherBetter(m) ? -1 : 1
    const val = (r: (typeof meansRows)[number]) => r.cells[m]?.mean
    const rows = [...meansRows].sort((a, b) => {
      const av = val(a)
      const bv = val(b)
      if (av == null && bv == null) return a.t.n - b.t.n
      if (av == null) return 1
      if (bv == null) return -1
      return (av - bv) * dir || a.t.n - b.t.n
    })
    const rank = new Map(rows.filter((r) => val(r) != null).map((r, i) => [r.t.n, i + 1]))
    if (sort.rev) rows.reverse()
    return { rows, rank }
    // libRev: a late library load can flip which direction is 'better'
  }, [meansRows, sort, libRev])

  /** RCBD ANOVA per measure, when every treatment carries the same complete
   * block count (block = position in the treatment's plot list). */
  const anovas = useMemo(() => {
    const out: Record<string, Anova> = {}
    for (const m of measures) {
      const data: Record<string, number[]> = {}
      let ok = trts.length >= 2
      let r: number | null = null
      for (const t of trts) {
        const plots = t.components?.plots ?? []
        const vals = plots.map((p) => byPlot.values.get(p)?.[m])
        if (vals.some((v) => v === undefined) || !vals.length) {
          ok = false
          break
        }
        if (r === null) r = vals.length
        if (vals.length !== r) {
          ok = false
          break
        }
        data[`T${t.n}`] = vals as number[]
      }
      if (!ok) continue
      const a = rcbdAnova(data)
      if (a) out[m] = a
    }
    return out
  }, [measures, trts, byPlot])

  /** Plant-level readings and provisional flags live in the score notes —
   * surface them structurally rather than as prose. */
  const plantDetail = (plot: number, m: string): { plants: string[] | null; provisional: boolean; rest: string | null } => {
    const row = scores.find((s) => s.plot === plot && s.measure === m)
    if (!row?.note) return { plants: null, provisional: false, rest: null }
    const provisional = /PROVISIONAL/i.test(row.note)
    const match = row.note.match(/plants\s+([^—[]+)/i)
    const plants = match ? match[1].trim().replace(/\s+$/, '').split('/').map((s) => s.trim()) : null
    return { plants, provisional, rest: row.note }
  }
  const plotProvisional = (plot: number) => scores.some((s) => s.plot === plot && s.note && /PROVISIONAL/i.test(s.note))

  const scatter = useMemo(() => {
    const pts: Array<{ plot: number; x: number; y: number; trt: TreatmentRow | undefined }> = []
    for (const [plot, v] of byPlot.values) {
      if (v[xM] !== undefined && v[yM] !== undefined) pts.push({ plot, x: v[xM], y: v[yM], trt: trtOf.get(plot) })
    }
    const r = pearson(pts.map((p) => p.x), pts.map((p) => p.y))
    return { pts, r }
  }, [byPlot, xM, yM, trtOf])

  // lazy thumbnails for the selected plot
  useEffect(() => {
    if (selPlot === null) return
    const want = photos.filter((p) => p.plot === selPlot).slice(0, 12)
    void (async () => {
      for (const p of want) {
        if (thumbs[p.storage_path]) continue
        const url = await photoObjectUrl(p.storage_path)
        if (url) {
          urlsRef.current.push(url)
          setThumbs((cur) => ({ ...cur, [p.storage_path]: url }))
        }
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selPlot, photos])

  const showTip = (e: React.MouseEvent, lines: string[]) => setTip({ x: e.clientX + 14, y: e.clientY + 10, lines })

  const saveEdit = async () => {
    if (!edit || selPlot === null || !trialId || edit.busy) return
    const row = scores.find((s) => s.plot === selPlot && s.measure === edit.measure)
    const newVal = Number(edit.val)
    if (!row || !Number.isFinite(newVal) || !edit.reason.trim()) return
    setEdit({ ...edit, busy: true })
    const token = await portalToken()
    if (!token) {
      setEdit(null)
      return
    }
    const ok = await correctScore(row.id, trialId, selPlot, edit.measure, Number(row.value), newVal, edit.reason.trim(), token, curRound)
    if (ok) {
      const sc = await loadScores(trialId, token)
      if (sc) setScores(sc)
    }
    setEdit(null)
  }

  const saveRecheck = async () => {
    if (!recheck || selPlot === null || !trialId || recheck.busy || !recheck.reason.trim()) return
    const row = scores.find((s) => s.plot === selPlot && s.measure === recheck.measure)
    if (!row) return
    setRecheck({ ...recheck, busy: true })
    const token = await portalToken()
    if (token && (await requestRecheck(row.id, row.note, recheck.reason, token))) {
      const sc = await loadScores(trialId, token)
      if (sc) setScores(sc)
    }
    setRecheck(null)
  }

  const saveOp = async () => {
    if (!newOp || !trialId || opBusy) return
    setOpBusy(true)
    const token = await portalToken()
    if (token && (await addOperation(trialId, newOp, token))) {
      setOps((await loadOperations(trialId, token)) ?? [])
      setNewOp(null)
    }
    setOpBusy(false)
  }

  const trial = trials?.find((t) => t.id === trialId)
  const model = useMemo(() => {
    if (!trial?.sown_date || !fixture) return null
    return seasonSummary(fixture, weather, trial.sown_date, trial.crop, trial.variety)
  }, [trial, weather, fixture, cals])
  const wxSource = useMemo(() => {
    const src = new Set(weather.map((w) => w.source))
    if (!src.size) return ''
    return src.has('station') ? (src.size > 1 ? 'station + SILO grid' : 'weather station') : 'SILO 5 km grid'
  }, [weather])

  if (state === 'signedout')
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: GREY, fontSize: 14 }}>
        Sign in (bottom left) to see live results.
      </div>
    )

  const selPhotos = selPlot !== null ? photos.filter((p) => p.plot === selPlot) : []
  const cell = 46

  return (
    <div style={{ flex: 1, minWidth: 0, display: 'flex', overflow: 'hidden' }}>
      <div style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: '22px 24px 30px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, marginBottom: 4 }}>
          <div style={{ fontSize: 21, fontWeight: 800, color: INK }}>Results</div>
          {loadErr && <span style={{ fontSize: 12, color: '#A93414', marginRight: 10 }}>{loadErr}</span>}
          <select value={trialId ?? ''} onChange={(e) => setTrialId(e.target.value)} style={{ font: 'inherit', fontSize: 13, fontWeight: 600, padding: '6px 10px', borderRadius: 8, border: `1px solid ${HAIR}`, background: '#fff', maxWidth: 420 }}>
            {(trials ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          {state === 'loading' && <span style={{ fontSize: 12, color: GREY }}>Loading…</span>}
          {scores.length > 0 && (
            <span
              onClick={() =>
                exportResults(
                  trial?.name ?? 'trial',
                  measures,
                  label,
                  meansRows.map((r) => ({ n: r.t.n, name: r.t.name, recipe: r.t.recipe, plots: r.plots, cells: r.cells })),
                  Object.fromEntries(measures.map((m) => [m, anovas[m]?.letters ?? {}])),
                  Object.fromEntries(measures.map((m) => [m, anovas[m] ? { lsd05: anovas[m].lsd05, cv: anovas[m].cv } : undefined])),
                  [...byPlot.values.entries()].sort((a, b) => a[0] - b[0]).map(([plot, values]) => ({
                    plot,
                    trt: trtOf.get(plot) ? `T${trtOf.get(plot)!.n} ${trtOf.get(plot)!.name}` : '',
                    values,
                    note: (byPlot.notes.get(plot) ?? []).join(' | '),
                  })),
                  measures.map((m) => LIBRARY.get(m) ?? null)
                )
              }
              style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, color: GREEN, cursor: 'pointer', border: `1.5px solid #9CC7B2`, borderRadius: 8, padding: '6px 12px', background: '#E3F1EA' }}
            >
              Export results (.xlsx)
            </span>
          )}
        </div>
        <div style={{ fontSize: 12, color: GREY, marginBottom: 16 }}>
          {scores.length} synced scores · {new Set(scores.map((s) => s.plot)).size} plots · {photos.length} photo records — tap a plot anywhere for detail and photos
          {rounds.length > 1 && (
            <span style={{ marginLeft: 12, display: 'inline-flex', gap: 5, verticalAlign: 'middle' }}>
              {rounds.map((r) => (
                <span key={r} onClick={() => setRound(r)} title={roundDates.get(r) ? `first scored ${new Date(roundDates.get(r)!).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}` : undefined} style={{ fontSize: 11, fontWeight: 700, padding: '2px 9px', borderRadius: 99, cursor: 'pointer', border: `1.5px solid ${curRound === r ? GREEN : HAIR}`, color: curRound === r ? GREEN : '#3E403E', background: curRound === r ? '#E3F1EA' : '#fff' }}>
                  Assessment {r}
                  {roundDates.get(r) ? <span style={{ fontWeight: 600, color: curRound === r ? GREEN : GREY }}> · {new Date(roundDates.get(r)!).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</span> : null}
                </span>
              ))}
            </span>
          )}
          <span onClick={() => setDetOpen(!detOpen)} style={{ marginLeft: 10, fontWeight: 700, color: GREEN, cursor: 'pointer' }}>
            {detOpen ? 'Hide trial details ▴' : 'Trial details ▾'}
          </span>
        </div>

        {/* trial details: agronomy, design, spray history */}
        {detOpen && trial && (
          <div style={{ ...card, marginBottom: 16, padding: '14px 16px' }}>
            <div style={{ display: 'flex', gap: 26, flexWrap: 'wrap', marginBottom: 12 }}>
              {(
                [
                  ['CROP', [trial.crop, trial.variety].filter(Boolean).join(' · ') || '—'],
                  ['SOWN', trial.sown_date ?? '—'],
                  ['SITE', [trial.site?.property, trial.site?.town].filter(Boolean).join(', ') || '—'],
                  ['SEASON', `${trial.season ?? '—'} · ${trial.status}`],
                  [
                    'DESIGN',
                    trial.design?.type
                      ? [trial.design.type, trial.design.reps && `${trial.design.reps} reps`, trial.design.grid && `${trial.design.grid.rows} × ${trial.design.grid.positions} grid`, trial.design.plot && `${trial.design.plot.widthM} × ${trial.design.plot.lengthM} m plots`].filter(Boolean).join(' · ')
                      : '—',
                  ],
                  ['SPRAY SETUP', trial.spraying?.waterRateLPerHa ? `${trial.spraying.waterRateLPerHa} L/ha water · ${trial.spraying.sprayVolumePerPlotMl} mL/plot · ${trial.spraying.batchVolumeL} L batches` : '—'],
                ] as Array<[string, string]>
              ).map(([k, v]) => (
                <div key={k}>
                  <div style={eyebrow}>{k}</div>
                  <div style={{ fontSize: 12.5, color: INK, fontWeight: 600 }}>{v}</div>
                </div>
              ))}
            </div>
            {model && (
              <div style={{ marginBottom: 14 }}>
                <div style={eyebrow}>SEASON &amp; STAGE — THERMAL-TIME MODEL</div>
                <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'baseline', margin: '4px 0 8px' }}>
                  <div style={{ fontSize: 15, fontWeight: 800, color: GREEN }} data-testid="stage-now">
                    ~{model.currentGS} <span style={{ fontWeight: 600, color: INK }}>{model.currentLabel}</span>
                  </div>
                  <span style={{ fontSize: 12, color: GREY }}>
                    {model.ttNow} °Cd since sowing · {model.rainSinceSowing} mm rain · to {model.asOf} · {wxSource}
                  </span>
                  <span
                    onClick={() => {
                      if (wxBusy) return
                      setWxBusy(true)
                      void (async () => {
                        const token = await portalToken()
                        if (token) {
                          await refreshWeather(token)
                          const t = trials?.find((x) => x.id === trialId)
                          if (t?.site_id) setWeather((await loadSiteWeather(t.site_id, token)) ?? [])
                        }
                        setWxBusy(false)
                      })()
                    }}
                    style={{ fontSize: 11, fontWeight: 700, color: GREEN, cursor: 'pointer', border: '1.5px solid #9CC7B2', borderRadius: 7, padding: '3px 9px', background: '#E3F1EA', opacity: wxBusy ? 0.5 : 1 }}
                  >
                    {wxBusy ? 'Updating…' : 'Refresh weather'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {model.stages.map((s) => (
                    <span
                      key={s.code}
                      title={`${s.tt} °Cd · window ${s.window[0]} → ${s.window[1]}`}
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        borderRadius: 7,
                        padding: '3px 8px',
                        background: s.status === 'predicted' ? '#F2F3F2' : '#E3F1EA',
                        color: s.status === 'predicted' ? GREY : GREEN,
                        border: `1px solid ${s.status === 'predicted' ? '#E0E1E0' : '#9CC7B2'}`,
                      }}
                    >
                      {s.code} {s.label} · {s.status === 'predicted' ? '~' : ''}
                      {new Date(s.date + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}
                    </span>
                  ))}
                </div>
                <div style={{ fontSize: 10.5, color: GREY, marginTop: 6 }}>
                  Model estimate: degree-days (base 0 °C) from sowing on {wxSource} actuals, projected forward on 10-year day-of-year normals (±7% window — hover a stage for its range). Green = reached, grey ~ = projected. Confirm in paddock before acting.
                </div>
              </div>
            )}
            <div style={eyebrow}>SPRAY HISTORY</div>
            {ops.filter((o) => o.kind === 'spray').length === 0 && <div style={{ fontSize: 12, color: GREY }}>No spray operations recorded yet.</div>}
            {ops
              .filter((o) => o.kind === 'spray')
              .map((o, i) => (
                <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', padding: '5px 0', borderBottom: '1px solid #F2F3F2', fontSize: 12.5 }}>
                  <b style={{ color: GREEN }}>{o.timing ?? '—'} spray</b>
                  <span style={{ fontWeight: 700 }}>{o.conditions?.Date ?? new Date(o.performed_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                  {o.detail?.sprayed && <span style={{ color: GREY }}>{o.detail.sprayed.length} plots</span>}
                  {Object.entries(o.conditions ?? {})
                    .filter(([k]) => k !== 'Date')
                    .map(([k, v]) => (
                      <span key={k} style={{ fontSize: 11, color: GREY }}>
                        {k} <b style={{ color: '#3E403E' }}>{v}</b>
                      </span>
                    ))}
                  {o.equipment_id && (
                    <span style={{ fontSize: 11, color: GREY }} title={equipSummary(o.equipment_id.detail)}>
                      rig <b style={{ color: '#3E403E' }}>{o.equipment_id.name}</b>
                    </span>
                  )}
                  {o.detail?.note && <span style={{ fontSize: 11, color: GREY, width: '100%' }}>{o.detail.note}</span>}
                </div>
              ))}
            {ops.filter((o) => o.kind !== 'spray').length > 0 && (
              <>
                <div style={{ ...eyebrow, marginTop: 12 }}>SOWING, FERTILISER &amp; OBSERVATIONS</div>
                {ops
                  .filter((o) => o.kind !== 'spray')
                  .map((o, i) => (
                    <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', padding: '5px 0', borderBottom: '1px solid #F2F3F2', fontSize: 12.5 }}>
                      <b style={{ color: GREEN }}>{o.kind}</b>
                      <span style={{ fontWeight: 700 }}>{o.timing ?? '—'}</span>
                      <span style={{ color: GREY }}>{o.performed_at ? new Date(o.performed_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : 'date not recorded'}</span>
                      {o.detail?.note && <span style={{ fontSize: 11, color: GREY, width: '100%' }}>{o.detail.note}</span>}
                    </div>
                  ))}
              </>
            )}
            {newOp ? (
              <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 8, background: '#FAFBFA', border: '1px solid #EDEEED' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr 150px', gap: 8, marginBottom: 8 }}>
                  <select value={newOp.kind} onChange={(e) => setNewOp({ ...newOp, kind: e.target.value as NewOperation['kind'] })} style={{ font: 'inherit', fontSize: 12.5, padding: '5px 7px', borderRadius: 6, border: `1px solid ${HAIR}` }}>
                    <option value="spray">spray</option>
                    <option value="sow">sow</option>
                    <option value="fertilise">fertilise</option>
                    <option value="observation">observation</option>
                  </select>
                  <input value={newOp.timing ?? ''} onChange={(e) => setNewOp({ ...newOp, timing: e.target.value })} placeholder="Timing or label — B, IBS, topdress, blanket" style={{ font: 'inherit', fontSize: 12.5, padding: '5px 7px', borderRadius: 6, border: `1px solid ${HAIR}` }} />
                  <input type="date" value={newOp.performed_at ?? ''} onChange={(e) => setNewOp({ ...newOp, performed_at: e.target.value })} style={{ font: 'inherit', fontSize: 12.5, padding: '5px 7px', borderRadius: 6, border: `1px solid ${HAIR}` }} />
                </div>
                <input value={newOp.note} onChange={(e) => setNewOp({ ...newOp, note: e.target.value })} placeholder="What went on and at what rate, who did it, conditions" style={{ width: '100%', boxSizing: 'border-box', font: 'inherit', fontSize: 12.5, padding: '5px 7px', borderRadius: 6, border: `1px solid ${HAIR}`, marginBottom: 8 }} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <span onClick={saveOp} style={{ fontSize: 12, fontWeight: 800, color: '#fff', background: opBusy || !newOp.note.trim() ? '#B7C9C0' : GREEN, padding: '6px 12px', borderRadius: 7, cursor: opBusy || !newOp.note.trim() ? 'not-allowed' : 'pointer' }}>Save operation</span>
                  <span onClick={() => setNewOp(null)} style={{ fontSize: 12, fontWeight: 700, color: GREY, padding: '6px 10px', cursor: 'pointer' }}>Cancel</span>
                </div>
              </div>
            ) : (
              <div onClick={() => setNewOp({ kind: 'spray', timing: '', performed_at: new Date().toISOString().slice(0, 10), note: '' })} style={{ marginTop: 8, fontSize: 12, fontWeight: 700, color: GREEN, cursor: 'pointer' }}>
                + Record an operation from the office
              </div>
            )}
            {issues.length > 0 && (
              <>
                <div style={{ ...eyebrow, marginTop: 12 }}>FIELD ISSUES FROM THE PHONE · {issues.filter((i) => i.status === 'open').length} OPEN</div>
                {issues.map((i) => (
                  <div key={i.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', padding: '5px 0', borderBottom: '1px solid #F2F3F2', fontSize: 12.5 }}>
                    <b style={{ fontFamily: MONO }}>{i.plot}</b>
                    <b style={{ color: i.status === 'open' ? '#cf4520' : GREEN }}>{i.kind}</b>
                    <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.06em', padding: '2px 6px', borderRadius: 4, background: i.status === 'open' ? '#FBEDE8' : '#E3F1EA', color: i.status === 'open' ? '#cf4520' : '#00623C' }}>{i.status.toUpperCase()}</span>
                    <span style={{ color: GREY }}>{new Date(i.raised_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</span>
                    <span style={{ fontSize: 11.5, color: '#3E403E', width: '100%' }}>{i.text}</span>
                    {i.fix && <span style={{ fontSize: 11, color: '#00623C', width: '100%' }}>✓ {i.fix}</span>}
                  </div>
                ))}
              </>
            )}
            {siteRec && (
              <>
                <div style={{ ...eyebrow, marginTop: 12 }}>SITE RECORD FROM THE PHONE · {new Date(siteRec.recorded_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}{siteRec.recorded_by?.name ? ` · ${siteRec.recorded_by.name}` : ''}</div>
                <div style={{ display: 'flex', gap: 26, flexWrap: 'wrap', fontSize: 12 }}>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 800, color: GREY, letterSpacing: '.08em' }}>CORNERS</div>
                    {siteRec.pinned && siteRec.corners ? (
                      <div style={{ fontFamily: MONO, fontSize: 11 }}>
                        A {siteRec.corners.A.lat.toFixed(6)}, {siteRec.corners.A.lng.toFixed(6)} ±{siteRec.corners.A.accuracy.toFixed(1)} m<br />
                        B {siteRec.corners.B.lat.toFixed(6)}, {siteRec.corners.B.lng.toFixed(6)} ±{siteRec.corners.B.accuracy.toFixed(1)} m<br />
                        bearing {siteRec.bearing_deg ?? '—'}° · front edge {siteRec.front_edge_m ?? '—'} m · plots marked pegged
                      </div>
                    ) : (
                      <div style={{ color: GREY }}>not pinned on the phone yet</div>
                    )}
                  </div>
                  {siteRec.fert.length > 0 && (
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 800, color: GREY, letterSpacing: '.08em' }}>FERTILISER NOTED ON THE PHONE</div>
                      {siteRec.fert.map((f, i) => (
                        <div key={i}>
                          <b>{f.t}</b> <span style={{ color: GREY }}>{f.s} · {f.d}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {siteRec.notes && (
                    <div style={{ flexBasis: '100%' }}>
                      <div style={{ fontSize: 10, fontWeight: 800, color: GREY, letterSpacing: '.08em' }}>SITE NOTES</div>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{siteRec.notes}</div>
                    </div>
                  )}
                </div>
              </>
            )}
            <div style={{ ...eyebrow, marginTop: 12 }}>SOIL TESTS</div>
            {soil.length === 0 && <div style={{ fontSize: 12, color: GREY }}>No soil tests recorded for this site yet — send the lab reports in and they'll live here.</div>}
            {soil.map((s) => (
              <div key={s.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', padding: '5px 0', borderBottom: '1px solid #F2F3F2', fontSize: 12.5 }}>
                <b style={{ color: GREEN }}>
                  {s.depth_from_cm}–{s.depth_to_cm} cm
                </b>
                <span style={{ fontWeight: 700 }}>{new Date(s.sampled_on + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                {s.lab && <span style={{ color: GREY }}>{s.lab}</span>}
                {Object.entries(s.results).map(([k, v]) => (
                  <span key={k} style={{ fontSize: 11, color: GREY }}>
                    {k} <b style={{ color: '#3E403E' }}>{String(v)}</b>
                  </span>
                ))}
                {s.note && <span style={{ fontSize: 11, color: GREY, width: '100%' }}>{s.note}</span>}
              </div>
            ))}
            {(trial.design?.notes?.length ?? 0) > 0 && (
              <>
                <div style={{ ...eyebrow, marginTop: 12 }}>DESIGN NOTES</div>
                {trial.design!.notes!.map((n, i) => (
                  <div key={i} style={{ fontSize: 11.5, color: '#3E403E', lineHeight: 1.5, marginBottom: 3 }}>
                    · {n}
                  </div>
                ))}
              </>
            )}
            {trial.aim && (
              <>
                <div style={{ ...eyebrow, marginTop: 12 }}>AIM</div>
                <div style={{ fontSize: 12, color: '#3E403E', lineHeight: 1.55 }}>{trial.aim}</div>
              </>
            )}
          </div>
        )}

        {trial && (trial.trial_type === 'paddock_scale' || trial.layout) && (
          <YieldImport
            trial={trial}
            hasPlots={!!trial.layout}
            rounds={rounds}
            onScoresWritten={() => {
              void (async () => {
                const token = await portalToken()
                if (!token) return
                const sc = await loadScores(trialId!, token)
                if (sc) setScores(sc)
              })()
            }}
          />
        )}

        {/* files on Drive and uploaded documents for this trial */}
        {docs.length > 0 && (() => {
          const folderOf = (d: DocumentRow) => (d.parsed?.folder ?? 'Uploaded').replace(/^Trials \d{4}\/?/, '') || 'Trials'
          const groups = new Map<string, DocumentRow[]>()
          for (const d of docs) groups.set(folderOf(d), [...(groups.get(folderOf(d)) ?? []), d])
          const tag = (d: DocumentRow) => {
            const p = d.parsed ?? {}
            const bits: string[] = []
            if (p.plot != null) bits.push(`plot ${p.plot}`)
            if (p.timing) bits.push(p.timing)
            if (p.leaf) bits.push(p.leaf)
            if (p.flight?.flightDate) bits.push(`flown ${new Date(p.flight.flightDate + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}${p.flight.maxAltM != null ? ` · ${Math.round(p.flight.maxAltM)} m` : ''}`)
            else if (p.takenAt) bits.push(new Date(p.takenAt.replace(' ', 'T')).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }))
            if (p.camera) bits.push(p.camera)
            return bits.join(' · ')
          }
          const statusColor = (st?: string) => (st?.startsWith('imported') ? GREEN : st === 'photo' || st === 'folder' || st?.startsWith('read') ? GREY : '#9C6212')
          return (
            <div style={{ ...card, marginBottom: 16 }}>
              <div style={eyebrow}>
                FILES · {docs.length} — {[...groups.keys()].length} folder{groups.size === 1 ? '' : 's'}
              </div>
              {[...groups.entries()]
                .sort((a, b) => a[0].localeCompare(b[0]))
                .map(([folder, items]) => {
                  const photos = items.filter((d) => d.parsed?.status === 'photo' || d.parsed?.status === 'drone subtitle/telemetry')
                  const files = items.filter((d) => !photos.includes(d))
                  const open = openFolders[folder] ?? photos.length <= 6
                  return (
                    <div key={folder} style={{ padding: '6px 0', borderBottom: '1px solid #F2F3F2' }}>
                      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', fontSize: 12 }}>
                        <b style={{ color: INK }}>{folder}</b>
                        <span style={{ color: GREY, fontSize: 11 }}>
                          {files.length ? `${files.length} file${files.length === 1 ? '' : 's'}` : ''}
                          {files.length && photos.length ? ' · ' : ''}
                          {photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'}` : ''}
                        </span>
                        {photos.length > 6 && (
                          <span onClick={() => setOpenFolders({ ...openFolders, [folder]: !open })} style={{ fontSize: 11, fontWeight: 700, color: GREEN, cursor: 'pointer' }}>
                            {open ? 'Hide photos ▴' : 'Show photos ▾'}
                          </span>
                        )}
                      </div>
                      {files.map((d) => {
                        const url = documentUrl(d)
                        return (
                          <div key={d.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', padding: '3px 0 3px 12px', fontSize: 12 }}>
                            {url ? (
                              <a href={url} target="_blank" rel="noreferrer" style={{ color: GREEN, fontWeight: 700, textDecoration: 'none' }}>
                                {d.filename} ↗
                              </a>
                            ) : d.storage_path.startsWith('supa:') ? (
                              <span onClick={async () => { const w = window.open('', '_blank'); const token = await portalToken(); if (!token || !(await openStoredDocument(d, token, w))) alert('Could not open that file.') }} style={{ color: GREEN, fontWeight: 700, cursor: 'pointer' }}>
                                {d.filename} ↗
                              </span>
                            ) : (
                              <span style={{ fontWeight: 700, color: INK }}>{d.filename}</span>
                            )}
                            {d.parsed?.status && <span style={{ fontSize: 10.5, fontWeight: 700, color: statusColor(d.parsed.status) }}>{d.parsed.status}</span>}
                            {d.parsed?.note && <span style={{ fontSize: 11, color: GREY }}>{d.parsed.note}</span>}
                          </div>
                        )
                      })}
                      {open && photos.length > 0 && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '4px 0 2px 12px' }}>
                          {photos.map((d) => {
                            const url = documentUrl(d)
                            const t = tag(d)
                            return (
                              <a key={d.id} href={url ?? undefined} target="_blank" rel="noreferrer" title={d.filename + (t ? ` — ${t}` : '')} style={{ fontSize: 10.5, fontWeight: 700, color: GREEN, background: '#E3F1EA', border: '1px solid #9CC7B2', borderRadius: 6, padding: '2px 7px', textDecoration: 'none', whiteSpace: 'nowrap' }}>
                                {d.parsed?.plot != null ? `${d.parsed.plot}${d.parsed.leaf ? ' ' + d.parsed.leaf : ''}` : d.filename.replace(/\.[A-Za-z0-9]+$/, '')}
                                {d.parsed?.timing ? <span style={{ color: GREY, fontWeight: 600 }}> {d.parsed.timing}</span> : null}
                              </a>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              <div style={{ fontSize: 10.5, color: GREY, marginTop: 8 }}>Links open the original in Google Drive. Status shows what has been read into the database from each file.</div>
            </div>
          )
        })()}

        {/* treatment means */}
        <div style={{ ...card, marginBottom: 16, overflow: 'auto' }}>
          <div style={eyebrow}>TREATMENT MEANS — ACROSS REPS</div>
          <table style={{ borderCollapse: 'collapse', fontSize: 12.5, minWidth: 560 }}>
            <thead>
              <tr>
                {sort && <th style={{ textAlign: 'right', padding: '5px 8px 5px 2px', color: GREY, fontWeight: 700 }}>#</th>}
                <th style={{ textAlign: 'left', padding: '5px 10px 5px 2px', color: sort ? GREY : GREEN, fontWeight: 700, cursor: 'pointer' }} onClick={() => setSort(null)} title="Order by treatment number">
                  Trt
                </th>
                <th style={{ textAlign: 'left', padding: '5px 14px 5px 2px', color: GREY, fontWeight: 700 }}>Treatment</th>
                {measures.map((m) => (
                  <th
                    key={m}
                    style={{ textAlign: 'right', padding: '5px 12px', color: measure === m ? GREEN : GREY, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}
                    onClick={() => {
                      if (sort?.m === m) setSort({ m, rev: !sort.rev })
                      else {
                        setMeasure(m)
                        setSort({ m, rev: false })
                      }
                    }}
                    title="Click to rank best-first (again to reverse); also colours the plot map"
                  >
                    {label(m)}
                    {sort?.m === m && <span style={{ fontSize: 9 }}> {sort.rev ? '▲' : '▼'}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedMeans.rows.map(({ t, cells }) => {
                const sel = selTrt === t.n
                return (
                  <tr
                    key={t.n}
                    onClick={() => setSelTrt(sel ? null : t.n)}
                    style={{ cursor: 'pointer', background: sel ? '#E3F1EA' : t.n === 1 ? '#FAFAF8' : undefined }}
                    onMouseEnter={(e) => showTip(e, [t.name, t.recipe, `plots ${(t.components?.plots ?? []).join(' · ')}`])}
                    onMouseLeave={() => setTip(null)}
                  >
                    {sort && (
                      <td style={{ textAlign: 'right', padding: '5px 8px 5px 2px', fontWeight: 800, color: (sortedMeans.rank?.get(t.n) ?? 99) <= 3 ? GREEN : GREY, borderTop: `1px solid #F0F1F0`, verticalAlign: 'top', fontVariantNumeric: 'tabular-nums' }}>
                        {sortedMeans.rank?.get(t.n) ?? '—'}
                      </td>
                    )}
                    <td style={{ padding: '5px 10px 5px 2px', fontWeight: 700, color: INK, borderTop: `1px solid #F0F1F0`, verticalAlign: 'top' }}>T{t.n}</td>
                    <td style={{ padding: '5px 14px 5px 2px', color: INK, borderTop: `1px solid #F0F1F0`, whiteSpace: 'nowrap' }}>
                      {t.name}
                      {t.n !== 1 && (
                        <span style={{ marginLeft: 7, fontSize: 9, fontWeight: 800, letterSpacing: '.05em', padding: '2px 6px', borderRadius: 99, background: t.b_spray ? '#E3F1EA' : '#FBEAE3', color: t.b_spray ? '#00623C' : '#A93414' }}>
                          {t.b_spray ? 'A + B' : 'A ONLY'}
                        </span>
                      )}
                      <div style={{ fontSize: 10.5, color: GREY, whiteSpace: 'normal', maxWidth: 250, lineHeight: 1.35 }}>
                        {t.components?.aTiming ? (
                          <>
                            <b style={{ color: '#5a6b5f' }}>A</b> {t.components.aTiming}
                            {t.components.bTiming && (
                              <>
                                {' · '}
                                <b style={{ color: '#5a6b5f' }}>B</b> {t.components.bTiming}
                              </>
                            )}
                          </>
                        ) : (
                          t.recipe
                        )}
                      </div>
                    </td>
                    {measures.map((m) => (
                      <td key={m} style={{ textAlign: 'right', padding: '5px 12px', fontVariantNumeric: 'tabular-nums', color: INK, borderTop: `1px solid #F0F1F0`, whiteSpace: 'nowrap' }}>
                        {cells[m] === null ? (
                          <span style={{ color: '#C8CAC8' }}>—</span>
                        ) : (
                          <>
                            {cells[m]!.mean.toFixed(1)}
                            {anovas[m] && <b style={{ color: GREEN, fontSize: 11 }}> {anovas[m].letters[`T${t.n}`] ?? ''}</b>}
                            {cells[m]!.sd !== null && <span style={{ color: GREY, fontSize: 10.5 }}> ±{cells[m]!.sd!.toFixed(1)}</span>}
                          </>
                        )}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div style={{ fontSize: 11, color: GREY, marginTop: 8 }}>
            Mean ± SD across reps; letters from RCBD ANOVA + LSD 5% (treatments sharing a letter do not differ).
            {anovas[measure] && (
              <>
                {' '}For {label(measure)}: LSD <b style={{ color: '#3E403E' }}>{anovas[measure].lsd05.toFixed(1)}</b> · CV {anovas[measure].cv.toFixed(0)}% · F {Number.isFinite(anovas[measure].fTrt) ? anovas[measure].fTrt.toFixed(1) : '∞'} on {anovas[measure].dfTrt},{anovas[measure].dfError} df.
              </>
            )}{' '}
            Click a column header to rank best-first (again to reverse, Trt to reset); click a row for the rep breakdown.
          </div>

          {/* rep breakdown for the selected treatment */}
          {selTrt !== null &&
            (() => {
              const row = meansRows.find((r) => r.t.n === selTrt)
              if (!row) return null
              return (
                <div style={{ marginTop: 12, padding: '12px 14px', borderRadius: 10, background: '#FAFBFA', border: `1px solid #EDEEED` }}>
                  <div style={{ ...eyebrow, marginBottom: 6 }}>
                    T{row.t.n} {row.t.name.toUpperCase()} — PLOT BY PLOT
                  </div>
                  <table style={{ borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'left', padding: '3px 12px 3px 0', color: GREY, fontWeight: 700 }}>Measure</th>
                        {row.plots.map((p) => (
                          <th key={p} style={{ textAlign: 'right', padding: '3px 12px', color: GREEN, fontWeight: 700, cursor: 'pointer' }} onClick={() => setSelPlot(p)}>
                            {p}
                          </th>
                        ))}
                        <th style={{ textAlign: 'right', padding: '3px 12px', color: GREY, fontWeight: 700 }}>mean</th>
                        <th style={{ textAlign: 'right', padding: '3px 12px', color: GREY, fontWeight: 700 }}>CV%</th>
                      </tr>
                    </thead>
                    <tbody>
                      {measures.map((m) => {
                        const c = row.cells[m]
                        if (!c) return null
                        const byP = new Map(c.vals)
                        const cv = c.sd !== null && c.mean ? (c.sd / c.mean) * 100 : null
                        return (
                          <tr key={m}>
                            <td style={{ padding: '3px 12px 3px 0', color: '#3E403E', whiteSpace: 'nowrap' }}>{label(m)}</td>
                            {row.plots.map((p) => (
                              <td key={p} style={{ textAlign: 'right', padding: '3px 12px', fontVariantNumeric: 'tabular-nums' }}>
                                {byP.has(p) ? byP.get(p) : <span style={{ color: '#C8CAC8' }}>—</span>}
                              </td>
                            ))}
                            <td style={{ textAlign: 'right', padding: '3px 12px', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{c.mean.toFixed(1)}</td>
                            <td style={{ textAlign: 'right', padding: '3px 12px', color: GREY, fontVariantNumeric: 'tabular-nums' }}>{cv === null ? '—' : cv.toFixed(0)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  <div style={{ fontSize: 11, color: GREY, marginTop: 6 }}>{row.t.recipe}</div>
                </div>
              )
            })()}
        </div>

        {/* treatment ranking chart: means best-first for the active measure */}
        {(() => {
          const data = meansRows.filter((r) => r.cells[measure] != null).map((r) => ({ t: r.t, c: r.cells[measure]! }))
          if (data.length < 2) return null
          const dir = higherBetter(measure) ? -1 : 1
          data.sort((a, b) => (a.c.mean - b.c.mean) * dir || a.t.n - b.t.n)
          const maxV = Math.max(...data.map((d) => d.c.mean + (d.c.sd ?? 0))) * 1.08
          const GUT = 195
          const W = 900
          const ROW = 26
          const H = data.length * ROW + 34
          const x = (v: number) => GUT + (v / maxV) * (W - GUT - 72)
          const step = maxV > 40 ? 20 : maxV > 16 ? 10 : 5
          const ticks: number[] = []
          for (let v = 0; v <= maxV && ticks.length < 12; v += step) ticks.push(v)
          const letters = anovas[measure]?.letters ?? {}
          return (
            <div style={{ ...card, marginBottom: 16, overflow: 'auto' }}>
              <div style={eyebrow}>TREATMENT RANKING — {label(measure).toUpperCase()} · BEST FIRST</div>
              <svg width={W} height={H} style={{ display: 'block' }}>
                {ticks.map((v) => (
                  <g key={v}>
                    <line x1={x(v)} y1={12} x2={x(v)} y2={H - 18} stroke="#EFF0EF" strokeWidth={1} />
                    <text x={x(v)} y={H - 5} textAnchor="middle" fontSize={10} fill="#8A8C8A">
                      {v}
                    </text>
                  </g>
                ))}
                {data.map((d, i) => {
                  const y = 22 + i * ROW
                  const w = Math.max(x(d.c.mean) - x(0), 3)
                  const sd = d.c.sd
                  const letter = letters[`T${d.t.n}`] ?? ''
                  return (
                    <g
                      key={d.t.n}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelTrt(selTrt === d.t.n ? null : d.t.n)}
                      onMouseEnter={(e) =>
                        showTip(e, [
                          `#${i + 1} · T${d.t.n} ${d.t.name}`,
                          `${label(measure)}: ${d.c.mean.toFixed(1)}${sd != null ? ` ±${sd.toFixed(1)}` : ''}${letter ? ` · ${letter}` : ''}`,
                          `plots ${d.c.vals.map(([p]) => p).join(' · ')} → ${d.c.vals.map(([, v]) => v).join(' / ')}`,
                        ])
                      }
                      onMouseLeave={() => setTip(null)}
                    >
                      <text x={GUT - 8} y={y + 4} textAnchor="end" fontSize={11} fill="#3E403E" fontWeight={d.t.n === 1 ? 800 : 600}>
                        T{d.t.n} {d.t.name.length > 22 ? d.t.name.slice(0, 21) + '…' : d.t.name}
                      </text>
                      <path d={`M ${x(0)} ${y - 7} H ${x(0) + w - 4} a 4 4 0 0 1 4 4 v 6 a 4 4 0 0 1 -4 4 H ${x(0)} Z`} fill={d.t.n === 1 ? '#58585B' : GREEN} />
                      {sd != null && (
                        <g stroke="#9a9c9a" strokeWidth={1.5}>
                          <line x1={x(Math.max(d.c.mean - sd, 0))} y1={y} x2={x(d.c.mean + sd)} y2={y} />
                          <line x1={x(Math.max(d.c.mean - sd, 0))} y1={y - 4} x2={x(Math.max(d.c.mean - sd, 0))} y2={y + 4} />
                          <line x1={x(d.c.mean + sd)} y1={y - 4} x2={x(d.c.mean + sd)} y2={y + 4} />
                        </g>
                      )}
                      <text x={x(sd != null ? d.c.mean + sd : d.c.mean) + 6} y={y + 4} fontSize={10.5} fill="#3E403E" fontWeight={700}>
                        {d.c.mean.toFixed(1)}
                        {letter ? ` ${letter}` : ''}
                      </text>
                    </g>
                  )
                })}
              </svg>
              <div style={{ fontSize: 11, color: GREY, marginTop: 6 }}>
                Treatment means, best first ({higherBetter(measure) ? 'higher' : 'lower'} is better) · whiskers ±SD · treatments sharing a letter are not separated at LSD 5% · untreated in grey. Hover a bar for the rep values; click it for the full breakdown. Pick the measure in the table above.
              </div>
            </div>
          )
        })()}

        {/* plot heat map */}
        <div style={{ ...card, marginBottom: 16 }}>
          <div style={eyebrow}>PLOT MAP — {label(measure).toUpperCase()}</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            {measures.map((m) => (
              <span key={m} onClick={() => setMeasure(m)} style={{ fontSize: 11.5, fontWeight: 700, padding: '4px 10px', borderRadius: 99, cursor: 'pointer', border: `1.5px solid ${measure === m ? GREEN : HAIR}`, color: measure === m ? GREEN : '#3E403E', background: measure === m ? '#E3F1EA' : '#fff' }}>
                {label(m)}
              </span>
            ))}
          </div>
          <svg width={(grid.maxPos + 1.4) * cell} height={(grid.rows.length + 0.6) * cell} style={{ maxWidth: '100%' }}>
            {grid.rows.map((row, ri) =>
              Array.from({ length: grid.maxPos }, (_, pi) => {
                const plot = row * 100 + pi + 1
                const vals = byPlot.values.get(plot)
                const v = vals?.[measure]
                const t = trtOf.get(plot)
                const dim = selTrt !== null && t?.n !== selTrt
                const fill = v === undefined || !range ? '#F2F3F2' : rampColor(measure, range.max === range.min ? 0.5 : (v - range.min) / (range.max - range.min))
                const light = v !== undefined && range && (v - range.min) / (range.max - range.min || 1) > 0.55
                return (
                  <g
                    key={plot}
                    opacity={dim ? 0.25 : 1}
                    style={{ cursor: vals ? 'pointer' : 'default' }}
                    onClick={() => vals && setSelPlot(plot)}
                    onMouseEnter={(e) =>
                      vals &&
                      showTip(e, [
                        `Plot ${plot}${t ? ` · T${t.n} ${t.name}` : ''}`,
                        ...Object.entries(vals).map(([k, val]) => `${label(k)}: ${val}`),
                      ])
                    }
                    onMouseLeave={() => setTip(null)}
                  >
                    <rect x={(pi + 0.3) * cell} y={(ri + 0.3) * cell} width={cell - 2} height={cell - 2} rx={5} fill={fill} stroke={selPlot === plot ? INK : '#fff'} strokeWidth={selPlot === plot ? 2 : 1} />
                    <text x={(pi + 0.3) * cell + 5} y={(ri + 0.3) * cell + 13} fontSize={8.5} fontWeight={600} fill={v === undefined ? '#C0C2C0' : light ? '#fff' : '#5A5C5A'}>
                      {plot}
                    </text>
                    {v !== undefined && (
                      <text x={(pi + 0.3) * cell + 5} y={(ri + 0.3) * cell + 32} fontSize={12} fontWeight={700} fill={light ? '#fff' : INK}>
                        {Number.isInteger(v) ? v : v.toFixed(1)}
                      </text>
                    )}
                    {vals && plotProvisional(plot) && <circle cx={(pi + 0.3) * cell + cell - 10} cy={(ri + 0.3) * cell + 9} r={3.5} fill="#E8A13C" stroke="#fff" strokeWidth={1} />}
                  </g>
                )
              })
            )}
          </svg>
          {range && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: GREY, marginTop: 6 }}>
              {range.min.toFixed(0)}
              <div style={{ width: 120, height: 8, borderRadius: 4, background: `linear-gradient(to right, ${rampColor(measure, 0)}, ${rampColor(measure, 1)})` }} />
              {range.max.toFixed(0)} · grey = no data
            </div>
          )}
        </div>

        {/* scatter */}
        <div style={card}>
          <div style={eyebrow}>PLAY — ONE MEASURE AGAINST ANOTHER, PER PLOT</div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8, fontSize: 12.5 }}>
            <select value={xM} onChange={(e) => setXM(e.target.value)} style={{ font: 'inherit', fontSize: 12.5, padding: '4px 8px', borderRadius: 7, border: `1px solid ${HAIR}` }}>
              {measures.map((m) => (
                <option key={m} value={m}>
                  x · {label(m)}
                </option>
              ))}
            </select>
            <select value={yM} onChange={(e) => setYM(e.target.value)} style={{ font: 'inherit', fontSize: 12.5, padding: '4px 8px', borderRadius: 7, border: `1px solid ${HAIR}` }}>
              {measures.map((m) => (
                <option key={m} value={m}>
                  y · {label(m)}
                </option>
              ))}
            </select>
            {scatter.r !== null && (
              <span style={{ color: GREY }}>
                r = <b style={{ color: INK }}>{scatter.r.toFixed(2)}</b> across {scatter.pts.length} plots
              </span>
            )}
          </div>
          {(() => {
            const W = 560
            const H = 300
            const P = 38
            const xs = scatter.pts.map((p) => p.x)
            const ys = scatter.pts.map((p) => p.y)
            if (!xs.length) return <div style={{ fontSize: 12, color: GREY, padding: '20px 0' }}>No plots carry both measures yet.</div>
            const xmin = Math.min(...xs)
            const xmax = Math.max(...xs)
            const ymin = Math.min(...ys)
            const ymax = Math.max(...ys)
            const X = (v: number) => P + ((v - xmin) / (xmax - xmin || 1)) * (W - P - 14)
            const Y = (v: number) => H - P + ((v - ymax) / (ymax - ymin || 1)) * (H - P - 14) * -1 - (H - P - 14)
            return (
              <svg width={W} height={H} style={{ maxWidth: '100%' }}>
                <line x1={P} y1={H - P} x2={W - 10} y2={H - P} stroke={HAIR} />
                <line x1={P} y1={14} x2={P} y2={H - P} stroke={HAIR} />
                <text x={(W + P) / 2} y={H - 8} fontSize={10.5} fill={GREY} textAnchor="middle">
                  {label(xM)}
                </text>
                <text x={12} y={(H - P) / 2} fontSize={10.5} fill={GREY} textAnchor="middle" transform={`rotate(-90 12 ${(H - P) / 2})`}>
                  {label(yM)}
                </text>
                {[xmin, xmax].map((v, i) => (
                  <text key={i} x={X(v)} y={H - P + 14} fontSize={9.5} fill={GREY} textAnchor="middle">
                    {v.toFixed(0)}
                  </text>
                ))}
                {[ymin, ymax].map((v, i) => (
                  <text key={i} x={P - 6} y={Y(v) + 3} fontSize={9.5} fill={GREY} textAnchor="end">
                    {v.toFixed(0)}
                  </text>
                ))}
                {scatter.pts.map((p) => {
                  const unt = p.trt?.n === 1
                  const sel = selTrt !== null && p.trt?.n === selTrt
                  const dim = selTrt !== null && !sel
                  return (
                    <circle
                      key={p.plot}
                      cx={X(p.x)}
                      cy={Y(p.y)}
                      r={sel ? 7 : 5}
                      fill={unt ? INK : GREEN}
                      opacity={dim ? 0.22 : 0.82}
                      stroke="#fff"
                      strokeWidth={1.5}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelPlot(p.plot)}
                      onMouseEnter={(e) => showTip(e, [`Plot ${p.plot}${p.trt ? ` · T${p.trt.n} ${p.trt.name}` : ''}`, `${label(xM)}: ${p.x}`, `${label(yM)}: ${p.y}`])}
                      onMouseLeave={() => setTip(null)}
                    />
                  )
                })}
                {(() => {
                  const u = scatter.pts.find((p) => p.trt?.n === 1)
                  return u ? (
                    <text x={X(u.x) + 9} y={Y(u.y) - 7} fontSize={10} fontWeight={700} fill={INK}>
                      untreated
                    </text>
                  ) : null
                })()}
              </svg>
            )
          })()}
        </div>
      </div>

      {/* plot detail drawer */}
      {selPlot !== null && (
        <div style={{ width: 320, flex: 'none', borderLeft: `1px solid ${HAIR}`, background: '#fff', overflow: 'auto', padding: '20px 18px' }}>
          <div style={{ display: 'flex', alignItems: 'baseline' }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: INK }}>Plot {selPlot}</div>
            <div onClick={() => setSelPlot(null)} style={{ marginLeft: 'auto', cursor: 'pointer', color: GREY, fontSize: 13, fontWeight: 700 }}>
              Close ✕
            </div>
          </div>
          {trtOf.get(selPlot) && (
            <div style={{ fontSize: 12.5, color: '#3E403E', margin: '2px 0 12px' }}>
              <b>T{trtOf.get(selPlot)!.n} · {trtOf.get(selPlot)!.name}</b>
              {trtOf.get(selPlot)!.n !== 1 && (
                <span style={{ marginLeft: 7, fontSize: 9, fontWeight: 800, letterSpacing: '.05em', padding: '2px 6px', borderRadius: 99, background: trtOf.get(selPlot)!.b_spray ? '#E3F1EA' : '#FBEAE3', color: trtOf.get(selPlot)!.b_spray ? '#00623C' : '#A93414' }}>
                  {trtOf.get(selPlot)!.b_spray ? 'A + B' : 'A ONLY'}
                </span>
              )}
              {trtOf.get(selPlot)!.components?.aTiming ? (
                <div style={{ fontSize: 11.5, color: GREY }}>
                  A: {trtOf.get(selPlot)!.components!.aTiming}
                  {trtOf.get(selPlot)!.components!.bTiming && <> · B: {trtOf.get(selPlot)!.components!.bTiming}</>}
                </div>
              ) : (
                <div style={{ fontSize: 11.5, color: GREY }}>{trtOf.get(selPlot)!.recipe}</div>
              )}
              {ops
                .filter((o) => o.kind === 'spray')
                .map((o, i) => {
                  const hit = o.detail?.sprayed?.includes(selPlot)
                  return (
                    <div key={i} style={{ fontSize: 11, marginTop: 3, color: hit ? '#00623C' : GREY }}>
                      {hit ? '✓' : '—'} {o.timing} spray {o.conditions?.Date ?? new Date(o.performed_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}
                      {hit ? ' · this plot sprayed' : ' · this plot skipped'}
                    </div>
                  )
                })}
            </div>
          )}
          <div style={eyebrow}>SCORES</div>
          {Object.entries(byPlot.values.get(selPlot) ?? {}).map(([k, v]) => {
            const d = plantDetail(selPlot, k)
            const editing = edit?.measure === k
            return (
              <div key={k} style={{ padding: '6px 0', borderBottom: '1px solid #F2F3F2' }}>
                <div style={{ display: 'flex', fontSize: 13, alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#3E403E' }}>{label(k)}</span>
                  {d.provisional && (
                    <span style={{ fontSize: 9, fontWeight: 800, letterSpacing: '.06em', color: '#8A5A00', background: '#FDF2DC', borderRadius: 4, padding: '2px 5px' }}>PROVISIONAL</span>
                  )}
                  <b style={{ marginLeft: 'auto', fontVariantNumeric: 'tabular-nums' }}>{v}</b>
                  <span title="Correct this value (logged)" onClick={() => setEdit(editing ? null : { measure: k, val: String(v), reason: '', busy: false })} style={{ cursor: 'pointer', color: editing ? INK : GREY, fontSize: 12 }}>
                    ✎
                  </span>
                  <span title="Ask the phone to re-score this plot" onClick={() => setRecheck(recheck?.measure === k ? null : { measure: k, reason: '', busy: false })} style={{ cursor: 'pointer', color: recheck?.measure === k ? INK : GREY, fontSize: 12 }}>
                    ⚑
                  </span>
                </div>
                {recheck?.measure === k && (
                  <div style={{ margin: '6px 0 2px', padding: '8px 9px', borderRadius: 8, background: '#FAFBFA', border: `1px solid #EDEEED` }}>
                    <input value={recheck.reason} onChange={(e) => setRecheck({ ...recheck, reason: e.target.value })} placeholder="Why it needs another look (shows on the phone)" style={{ width: '100%', boxSizing: 'border-box', font: 'inherit', fontSize: 12, padding: '5px 7px', borderRadius: 6, border: `1px solid ${HAIR}`, marginBottom: 6 }} />
                    <div style={{ display: 'flex', gap: 8 }}>
                      <span onClick={saveRecheck} style={{ fontSize: 11.5, fontWeight: 800, color: '#fff', background: recheck.reason.trim() && !recheck.busy ? GREEN : '#B7C9C0', padding: '5px 10px', borderRadius: 7, cursor: recheck.reason.trim() ? 'pointer' : 'not-allowed' }}>Ask for recheck</span>
                      <span onClick={() => setRecheck(null)} style={{ fontSize: 11.5, fontWeight: 700, color: GREY, padding: '5px 8px', cursor: 'pointer' }}>Cancel</span>
                    </div>
                  </div>
                )}
                {editing && (
                  <div style={{ margin: '6px 0 2px', padding: '8px 9px', borderRadius: 8, background: '#FAFBFA', border: `1px solid #EDEEED` }}>
                    <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                      <input type="number" value={edit.val} onChange={(e) => setEdit({ ...edit, val: e.target.value })} style={{ width: 70, font: 'inherit', fontSize: 12.5, padding: '5px 7px', borderRadius: 6, border: `1px solid ${HAIR}` }} />
                      <input placeholder="why (goes in the correction log)" value={edit.reason} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} style={{ flex: 1, font: 'inherit', fontSize: 12, padding: '5px 7px', borderRadius: 6, border: `1px solid ${HAIR}` }} />
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span onClick={() => void saveEdit()} style={{ fontSize: 12, fontWeight: 700, color: edit.reason.trim() ? GREEN : '#B8BAB8', cursor: edit.reason.trim() ? 'pointer' : 'default' }}>
                        {edit.busy ? 'Saving…' : 'Save correction'}
                      </span>
                      <span onClick={() => setEdit(null)} style={{ fontSize: 12, color: GREY, cursor: 'pointer' }}>
                        Cancel
                      </span>
                    </div>
                    <div style={{ fontSize: 10, color: GREY, marginTop: 5, lineHeight: 1.4 }}>
                      Old value, new value, who and why are written to the correction log. Measures the phone also holds (pgreen, lai) can be overwritten by its next sync.
                    </div>
                  </div>
                )}
                {d.plants && (
                  <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                    {d.plants.map((p, i) => (
                      <span key={i} title={`plant ${i + 1}`} style={{ fontSize: 10.5, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: '#3E403E', background: '#F2F3F2', borderRadius: 5, padding: '2px 7px' }}>
                        {p}
                      </span>
                    ))}
                    <span style={{ fontSize: 10, color: GREY, alignSelf: 'center' }}>per plant</span>
                  </div>
                )}
              </div>
            )
          })}
          {(byPlot.notes.get(selPlot) ?? []).length > 0 && (
            <>
              <div style={{ ...eyebrow, marginTop: 14 }}>FIELD NOTES</div>
              {(byPlot.notes.get(selPlot) ?? []).map((n, i) => (
                <div key={i} style={{ fontSize: 11.5, color: '#3E403E', lineHeight: 1.5, marginBottom: 6 }}>
                  {n}
                </div>
              ))}
            </>
          )}
          <div style={{ ...eyebrow, marginTop: 14 }}>PHOTOS · {selPhotos.length}</div>
          {selPhotos.length === 0 && <div style={{ fontSize: 11.5, color: GREY }}>No photo records for this plot.</div>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
            {selPhotos.slice(0, 12).map((p) => (
              <div key={p.storage_path} onClick={() => thumbs[p.storage_path] && setBigPhoto(thumbs[p.storage_path])} style={{ aspectRatio: '1', borderRadius: 8, background: thumbs[p.storage_path] ? `url(${thumbs[p.storage_path]}) center/cover` : 'repeating-linear-gradient(45deg,#F0F1F0 0 8px,#E8E9E8 8px 16px)', cursor: thumbs[p.storage_path] ? 'zoom-in' : 'default' }} title={thumbs[p.storage_path] ? 'View full size' : 'Not uploaded from the phone yet'} />
            ))}
          </div>
          {selPhotos.length > 0 && Object.keys(thumbs).length === 0 && (
            <div style={{ fontSize: 11, color: GREY, marginTop: 8 }}>Striped tiles = the file hasn’t been uploaded from the phone yet (sync with the latest app build uploads them).</div>
          )}
        </div>
      )}

      {/* full-size photo */}
      {bigPhoto && (
        <div onClick={() => setBigPhoto(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(10,10,10,.8)', zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'zoom-out' }}>
          <img src={bigPhoto} style={{ maxWidth: '92%', maxHeight: '92%', borderRadius: 10 }} />
        </div>
      )}

      {/* tooltip */}
      {tip && (
        <div style={{ position: 'fixed', left: tip.x, top: tip.y, zIndex: 90, background: INK, color: '#fff', borderRadius: 8, padding: '7px 10px', fontSize: 11.5, pointerEvents: 'none', maxWidth: 300 }}>
          {tip.lines.map((l, i) => (
            <div key={i} style={{ fontWeight: i === 0 ? 700 : 500, opacity: i === 0 ? 1 : 0.85 }}>
              {l}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
