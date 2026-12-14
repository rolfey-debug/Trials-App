/** Phone → office rows: spray runs per timing, voids, office corrections
 * honoured, issues, the site record and pegged plot polygons. */
import { asAppliedFrom, dropCorrected, issueRows, operationRows, pegKey, peggedPlotRows, scoreRows, siteRecordRow, sprayRun, sprayRuns, timingKeys, voidRows, withSprayRun, type ScoreRowOut } from '../src/lib/syncRows'
import type { TrialDoc, TrialState } from '../src/store/types'

let passed = 0
function check(name: string, cond: boolean) {
  if (!cond) {
    console.error('FAIL', name)
    process.exitCode = 1
  } else {
    passed++
  }
}

const T = '00000000-0000-0000-0000-000000009999'

const doc: TrialDoc = {
  id: T,
  trial: {
    name: 'Test', org: 'AGnVET', season: 2026, design: 'RCBD', reps: 2, grid: { rows: 2, positions: 3 }, repBands: { '1': [1], '2': [2] },
    plot: { widthM: 2, lengthM: 10, areaM2: 20 }, waterRateLPerHa: 100, sprayVolumePerPlotMl: 200, batchVolumeL: 1,
    timings: { A: { due: '14 Jul' }, B: { due: '18 Aug' } }, sourceDocument: 'test',
  },
  treatments: [
    { n: 1, name: 'Untreated', recipe: '', bSpray: false, plots: [101, 202] },
    { n: 2, name: 'Product', recipe: '', bSpray: true, plots: [102, 201] },
  ],
  cells: { '101': 1, '102': 2, '103': 'reserve', '201': 2, '202': 1, '203': 'spare' },
  marginalPlots: [],
  walkOrders: { assessment: '', fieldDay: '' },
  measures: { disease: [['rust', 'Rust', '%']], weeds: [], crop: [], defaultActive: ['rust'] },
  timingKeys: ['A', 'B', 'C'],
}

const base = (): TrialState => ({
  scores: {}, round: 1, rounds: {}, activeMeasures: ['rust'], assessIdx: 0, assessField: 'rust', blind: false, issues: [], relabel: {}, excluded: [],
  mixDone: {}, sprDone: {}, conditions: {}, walkI: 0, photos: [],
  site: { cooperator: [], paddock: [], fert: [], notes: '', pinned: false },
})

// --- timings and spray runs ---------------------------------------------------
check('timingKeys: plan order from the office', timingKeys(doc).join('') === 'ABC')
check('timingKeys: A and B when the office set none', timingKeys({}).join('') === 'AB')

const ts = base()
ts.mixDone = { 1: 'd', 2: 'd' }
ts.sprDone = { 1: 'd' }
withSprayRun(ts, 'B', (r) => void (r.sprDone[2] = '18 Aug · AR'))
withSprayRun(ts, 'B', (r) => void (r.conditions.Wind = '8 km/h'))
check('sprayRun A reads the legacy fields', Object.keys(sprayRun(ts, 'A').mixDone).length === 2)
check('withSprayRun B writes to sprayRuns', ts.sprayRuns?.B?.sprDone[2] === '18 Aug · AR' && ts.sprayRuns?.B?.conditions.Wind === '8 km/h')
check('withSprayRun A mutates the legacy trio', (withSprayRun(ts, 'A', (r) => void (r.sprDone[2] = 'x')), ts.sprDone[2] === 'x'))
check('sprayRun C is empty, not undefined', Object.keys(sprayRun(ts, 'C').mixDone).length === 0)
const runs = sprayRuns(ts, doc)
check('sprayRuns lists only timings with content', Object.keys(runs).join('') === 'AB')

const ops = operationRows(T, ts, doc) as Array<{ id: string; timing: string; detail: { sprayed: number[]; mixed: number[] }; conditions: Record<string, string> }>
check('one operations row per timing', ops.length === 2 && ops[0].timing === 'A' && ops[1].timing === 'B')
check('A row keeps its historical id', ops[0].id === (operationRows(T, { ...base(), sprDone: { 1: 'd' } }, doc) as Array<{ id: string }>)[0].id)
check('B row carries its own ticks and conditions', ops[1].detail.sprayed.join() === '2' && ops[1].conditions.Wind === '8 km/h')
check('A and B rows have different ids', ops[0].id !== ops[1].id)

// --- as-applied ---------------------------------------------------------------
const job = { origin: { lat: -35.9937, lng: 146.3921 }, strips: [{ boom: 'rear' as const, pass: 1, pts: Array.from({ length: 101 }, (_, i) => ({ l: { e: i, n: -3 }, r: { e: i, n: 3 } })) }] }
const aa = asAppliedFrom(job, { rear: 6, front: 2 })!
check('asApplied: one pass, 100 m, 600 m²', aa.passes === 1 && aa.lengthM === 100 && aa.areaM2Approx === 600)
check('asApplied: centreline runs east ~100 m', Math.abs((aa.lines[0].pts[aa.lines[0].pts.length - 1][1] - aa.lines[0].pts[0][1]) * 111320 * Math.cos((-35.9937 * Math.PI) / 180) - 100) < 1)
check('asApplied: null without a job', asAppliedFrom(null, {}) === null && asAppliedFrom({ origin: null, strips: [] }, {}) === null)
const big = { origin: job.origin, strips: Array.from({ length: 20 }, (_, p) => ({ boom: 'rear' as const, pass: p, pts: Array.from({ length: 500 }, (_, i) => ({ l: { e: i, n: p * 6 - 3 }, r: { e: i, n: p * 6 + 3 } })) })) }
const bigAa = asAppliedFrom(big, { rear: 6 })!
check('asApplied: thinned under the cap', bigAa.lines.reduce((n, l) => n + l.pts.length, 0) <= 1500 + 20)
const withAa = operationRows(T, ts, doc, { A: aa }) as Array<{ detail: { asApplied?: unknown } }>
check('operations row carries the as-applied record on its timing', !!withAa[0].detail.asApplied && !withAa[1].detail.asApplied)

// --- scores, voids and office corrections --------------------------------------
const sc = base()
sc.scores = { 101: { v: { rust: 20 }, photoIds: [], ts: Date.parse('2026-08-01T00:00:00Z'), by: 'AR', plants: { rust: [10, 30] } }, 102: { v: { rust: 5 }, photoIds: [], ts: Date.parse('2026-08-01T00:10:00Z'), by: 'AR' } }
sc.rounds = { 2: { 101: { v: { rust: 40 }, photoIds: [], ts: Date.parse('2026-09-01T00:00:00Z'), by: 'AR' } } }
sc.round = 3
const rows = scoreRows(T, sc, doc, 'uid')
check('scoreRows: current round under ts.round, finished round under its number', rows.some((r) => r.assessment === 3 && r.plot === 101 && r.value === 20) && rows.some((r) => r.assessment === 2 && r.value === 40))
check('scoreRows: plant readings travel in the note', rows.find((r) => r.assessment === 3 && r.plot === 101)!.note === 'plants 10/30')
const kept = dropCorrected(rows, [{ plot: 101, measure: 'rust', assessment: 3, made_at: '2026-08-15T00:00:00.000Z' }])
check('dropCorrected: the corrected row stays home, others go', kept.length === rows.length - 1 && !kept.some((r) => r.assessment === 3 && r.plot === 101))
const keptAll = dropCorrected(rows, [{ plot: 101, measure: 'rust', assessment: 3, made_at: '2026-07-01T00:00:00.000Z' }])
check('dropCorrected: a newer field value beats an older correction', keptAll.length === rows.length)
const keptStar = dropCorrected(rows, [{ plot: 101, measure: 'rust', assessment: null, made_at: '2026-10-01T00:00:00.000Z' }])
check('dropCorrected: a correction without a round guards every round of that plot/measure', keptStar.length === rows.length - 2)

const vd = base()
vd.scores = { 101: { v: {}, photoIds: [], ts: Date.parse('2026-08-01T00:00:00Z'), by: 'AR' } }
vd.voids = [{ pid: 101, measure: 'rust', round: 1, oldValue: 20, reason: 'wrong plot', ts: Date.parse('2026-08-02T00:00:00Z'), by: 'AR' }]
const v = voidRows(T, vd, doc, 'uid')
check('voidRows: null score row with the VOID note', v.scores.length === 1 && v.scores[0].value === null && v.scores[0].note === 'VOID — wrong plot' && v.scores[0].recorded_at === '2026-08-02T00:00:00.000Z')
check('voidRows: score row id matches the live row id', v.scores[0].id === scoreRows(T, { ...vd, scores: { 101: { v: { rust: 1 }, photoIds: [], ts: 1, by: 'x' } } }, doc, null)[0].id)
check('voidRows: value correction carries old value, null new value and the round', (v.corrections[0] as { kind: string; old_value: number; new_value: null; assessment: number }).kind === 'value' && (v.corrections[0] as { old_value: number }).old_value === 20 && (v.corrections[0] as { assessment: number }).assessment === 1)
vd.scores[101] = { v: { rust: 25 }, photoIds: [], ts: Date.parse('2026-08-03T00:00:00Z'), by: 'AR' }
check('voidRows: a re-score after the void spends it', voidRows(T, vd, doc, 'uid').scores.length === 0)

// --- issues --------------------------------------------------------------------
const is = base()
is.issues = [{ id: 7, pid: 102, type: 'Wrong bottle', txt: 'T2 bottle on 102', when: '2026-08-06T09:41:00Z', status: 'fixed', fix: 'Relabelled', corr: '102 · was T1 → now T2', wb: { applied: 2, intended: 1 } }]
const ir = issueRows(T, is, doc, 'uid') as Array<{ plot: number; kind: string; status: string; detail: { applied: number }; raised_at: string }>
check('issueRows: plot, kind, status and wrong-bottle detail', ir[0].plot === 102 && ir[0].kind === 'Wrong bottle' && ir[0].status === 'fixed' && ir[0].detail.applied === 2 && ir[0].raised_at === '2026-08-06T09:41:00.000Z')
check('issueRows: ids stable per issue', (issueRows(T, is, doc, 'uid') as Array<{ id: string }>)[0].id === (ir as unknown as Array<{ id: string }>)[0].id)

// --- site record and pegged plots -------------------------------------------
check('siteRecordRow: nothing to send on an empty site', siteRecordRow(T, base(), 'uid') === null)
const st = base()
st.site.fert.push({ t: 'Urea 60 kg/ha', s: 'topdress', d: '12 AUG' })
st.site.notes = 'Gate on the east side'
const sr = siteRecordRow(T, st, 'uid') as { fert: unknown[]; notes: string; pinned: boolean; corners: unknown }
check('siteRecordRow: fert and notes travel, unpinned has no corners', sr.fert.length === 1 && sr.notes === 'Gate on the east side' && sr.pinned === false && sr.corners === null)
check('pegKey: null until pinned', pegKey(st.site) === null && peggedPlotRows(T, st, doc) === null)
st.site.pinned = true
st.site.corners = { A: { lat: -35.9937, lng: 146.3921, accuracy: 1.2 }, B: { lat: -35.9937, lng: 146.39217, accuracy: 1.1 } }
const key1 = pegKey(st.site)!
st.site.corners.B.lng += 0.000001
check('pegKey: changes when a corner moves', key1 !== pegKey(st.site))
const pr = peggedPlotRows(T, st, doc)!
check('peggedPlotRows: treatment plots and the reserve, not the spare', pr.length === 5 && pr.some((p) => p.plot === 103 && p.kind === 'reserve') && !pr.some((p) => p.plot === 203))
const p101 = pr.find((p) => p.plot === 101)!
check('peggedPlotRows: WKT polygon with SRID, confirmed and pegged', p101.geom.startsWith('SRID=4326;POLYGON((') && p101.planned === false && p101.source === 'pegged' && p101.treatment === 1 && p101.rep === 1)
check('peggedPlotRows: row and position from the plot id', p101.row === 1 && p101.position === 1 && pr.find((p) => p.plot === 201)!.row === 2)
check('peggedPlotRows: a custom layout leaves placement to the office', peggedPlotRows(T, st, { ...doc, customGeometry: true }) === null)
const stripDoc: TrialDoc = { ...doc, plotLabels: { '101': 1, '102': 2, '201': 3, '202': 4 } }
check('peggedPlotRows: office plot numbers for strip-numbered demos', peggedPlotRows(T, st, stripDoc)!.find((p) => p.row === 2 && p.position === 1)!.plot === 3)

const r0: ScoreRowOut[] = []
check('dropCorrected: no corrections returns the rows untouched', dropCorrected(r0, []) === r0)

console.log(`syncRows: ${passed} checks passed`)
