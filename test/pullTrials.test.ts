/** Office → phone mapping: a builder-made trial and a workbook-shaped one
 * both become a usable TrialDoc; stored plot polygons become a locate grid. */
import { isStripNumbered, measureLibFor, plotList, storedPlotsFrom, trialDocFromOffice, isUuid, type OfficeMeasure, type OfficeTrial, refreshedOfficeDocs } from '../src/lib/pullTrials'
import { officePlot, plotLabel, positionLabel, assessmentOrder } from '../src/lib/trial'

let passed = 0
function check(name: string, cond: boolean) {
  if (!cond) {
    console.error('FAIL', name)
    process.exitCode = 1
  } else {
    passed++
  }
}

const lib: OfficeMeasure[] = [
  { key: 'rust_plot', label: 'Stripe rust % whole plot', unit: '%', group_key: 'disease', canonical: null },
  { key: 'rust', label: 'Stripe rust %', unit: '%', group_key: 'disease', canonical: 'rust_plot' },
  { key: 'ryegrass_m2', label: 'Annual ryegrass plants /m²', unit: 'plants/m²', group_key: 'weed', canonical: null },
  { key: 'vigour', label: 'Crop vigour score 0 to 10', unit: '0 to 10', group_key: 'crop', canonical: null },
  { key: 'yield_t_ha', label: 'Grain yield', unit: 't/ha', group_key: 'yield', canonical: null },
]

const builder: OfficeTrial = {
  id: '6f1c2a40-1b2c-4d5e-8f90-123456789abc',
  name: 'Lockhart Canola Fungicide 2027',
  season: 2027,
  status: 'approved',
  trial_type: 'plot',
  crop: 'Canola',
  variety: 'Hyola 970CL',
  sown_date: '2027-04-20',
  aim: 'Compare blackleg programs.',
  design: { type: 'RCBD', reps: 3, blocking: 'row', grid: { rows: 3, positions: 4 }, plot: { widthM: 2, lengthM: 10, areaM2: 20 }, sparePlots: [104, 204, 304], notes: ['seed A1B2'] },
  spraying: null,
  sites: { property: 'Hillview', town: 'Lockhart', paddock: 'Back 40', soil: 'Red loam', lat: -35.3, lng: 146.7 },
  clients: { name: 'J. Citizen', contact: { phone: '0400 000 000' } },
  treatments: [
    { n: 1, name: 'Untreated', recipe: 'Untreated', b_spray: false, components: { plots: [101, 202, 303], plotsByRep: { '1': 101, '2': 202, '3': 303 } } },
    { n: 2, name: 'Prosaro', recipe: 'A: Prosaro 300 mL/ha', b_spray: false, components: { plots: [102, 203, 301], plotsByRep: { '1': 102, '2': 203, '3': 301 } } },
    { n: 3, name: 'Aviator', recipe: 'A: Aviator 500 mL/ha · B: Aviator 500 mL/ha', b_spray: true, components: { plots: [103, 201, 302], plotsByRep: { '1': 103, '2': 201, '3': 302 } } },
  ],
  assessments: [
    { n: 2, timing: 'harvest', measures: ['yield_t_ha'], blind: false },
    { n: 1, timing: 'GS39', measures: ['rust_plot', 'vigour'], blind: true },
  ],
}

const doc = trialDocFromOffice(builder, lib)
check('id is the uuid', doc.id === builder.id && isUuid(doc.id))
check('grid from design', doc.trial.grid.rows === 3 && doc.trial.grid.positions === 4)
check('reps and design', doc.trial.reps === 3 && doc.trial.design === 'RCBD' && doc.trial.blocking === 'row')
check('rep bands from plotsByRep', JSON.stringify(doc.trial.repBands) === JSON.stringify({ '1': [1], '2': [2], '3': [3] }))
check('cells carry treatments', doc.cells['101'] === 1 && doc.cells['203'] === 2 && doc.cells['302'] === 3)
check('spare cells', doc.cells['104'] === 'spare' && doc.cells['304'] === 'spare')
check('treatment plots sorted', doc.treatments[1].plots.join() === '102,203,301' && doc.treatments[2].bSpray === true)
check('spray volume from water rate and area', doc.trial.waterRateLPerHa === 100 && doc.trial.sprayVolumePerPlotMl === 200)
check('batch volume covers reps with overage', doc.trial.batchVolumeL === 0.78)
check('measures grouped: planned first', doc.measures.disease[0][0] === 'rust_plot' && doc.measures.crop[0][0] === 'vigour')
check('yield lands in crop tab', doc.measures.crop.some((m) => m[0] === 'yield_t_ha'))
check('alias keys left out of the rest', !doc.measures.disease.some((m) => m[0] === 'rust'))
check('weeds from the library rest', doc.measures.weeds[0][0] === 'ryegrass_m2')
check('default active = first assessment', doc.measures.defaultActive.join() === 'rust_plot,vigour')
check('aim in notes', doc.notes?.[0] === 'Aim: Compare blackleg programs.' && doc.notes?.[1] === 'seed A1B2')

// Workbook-shaped record: plots stored as rep → plot objects, reserves, spraying block.
const workbook: OfficeTrial = {
  ...builder,
  id: 'a1a1a1a1-b2b2-4c3c-8d4d-e5e5e5e5e5e5',
  name: 'Matong style',
  design: { type: 'RCBD', reps: 3, grid: { rows: 12, positions: 8 }, plot: { widthM: 2, lengthM: 12, areaM2: 24 }, reservePlots: [703, 803], marginalPlots: [702, 802] },
  spraying: { waterRateLPerHa: 100, timings: { A: { applied: '2026-08-07' }, B: { due: 'GS39' } } },
  treatments: [
    { n: 1, name: 'Untreated', recipe: 'Water only', b_spray: false, components: { plots: { '1': 101, '2': 805, '3': 1007 } } },
    { n: 2, name: 'Aviator Xpro', recipe: 'A', b_spray: true, components: { plots: { '2': 205, '3': 906 }, perBatchMl: [6.3] } },
  ],
  assessments: [],
}
const wd = trialDocFromOffice(workbook, lib)
check('object plots become a list', wd.treatments[0].plots.join() === '101,805,1007' && plotList(workbook.treatments[1].components).join() === '205,906')
check('reserve cells', wd.cells['703'] === 'reserve' && wd.marginalPlots.join() === '702,802')
check('rep bands fall back to row blocks', JSON.stringify(wd.trial.repBands) === JSON.stringify({ '1': [1, 2, 3, 4], '2': [5, 6, 7, 8], '3': [9, 10, 11, 12] }))
check('timings map applied → sprayed and due', wd.trial.timings.A.sprayed === '2026-08-07' && wd.trial.timings.B.due === 'GS39')
check('perBatchMl carried', wd.treatments[1].perBatchMl?.[0] === 6.3)
check('no assessments: default active from library', wd.measures.defaultActive.length === 1 && wd.measures.defaultActive[0] === 'rust_plot')
check('measureLibFor alone', measureLibFor(workbook, lib).crop.length === 2)

// Stored plots: a 2 × 12 m polygon near Junee Reefs.
const stored = storedPlotsFrom([
  { plot: 101, geojson: { type: 'Polygon', coordinates: [[[147.50966, -34.71992], [147.50968, -34.71992], [147.50968, -34.71981], [147.50966, -34.71981], [147.50966, -34.71992]]] } },
  { plot: 102, geojson: null },
])
check('one polygon kept, null skipped', stored.length === 1 && stored[0].pid === 101)
check('corners are lat/lng', stored[0].corners.length === 4 && Math.abs(stored[0].corners[0].lat + 34.71992) < 1e-9 && Math.abs(stored[0].corners[0].lng - 147.50966) < 1e-9)
check('centre inside', stored[0].centre.lat > -34.71992 && stored[0].centre.lat < -34.71981)


// --- assessment plan rides along for the phone's round picker ----------------
check('assessment plan carried in round order', doc.assessments?.map((a) => `${a.n}:${a.timing}:${a.measures.join('+')}`).join(' ') === '1:GS39:rust_plot+vigour 2:harvest:yield_t_ha' && doc.assessments?.[0].blind === true)
check('no plan gives an empty list', wd.assessments?.length === 0)

// --- strip demo: office plots numbered 1..n (plot = strip number) -----------
const strips: OfficeTrial = {
  ...builder,
  id: '00000000-0000-0000-0000-000000002009',
  name: 'Rutherglen Forage Trial',
  trial_type: 'demonstration',
  design: { type: 'unreplicated variety strips', plot: { widthM: 2, lengthM: 12, areaM2: 24 }, notes: ['Plot number = treatment number'] },
  spraying: null,
  treatments: [
    { n: 1, name: 'Tetila', recipe: null, b_spray: false, components: { plots: { '1': 1 } } },
    { n: 2, name: 'Barberia', recipe: null, b_spray: false, components: { plots: { '1': 2 } } },
    { n: 50, name: 'Ford', recipe: null, b_spray: false, components: { plots: { '1': 50 } } },
    { n: 64, name: 'Blend', recipe: null, b_spray: false, components: { plots: { '1': 64 } } },
  ],
  assessments: [],
}
check('strip numbering detected', isStripNumbered([1, 2, 50, 64]) && !isStripNumbered([101, 205]) && !isStripNumbered([]))
const sd = trialDocFromOffice(strips, lib)
check('strips lie along the front edge as one row', sd.trial.grid.rows === 1 && sd.trial.grid.positions === 64)
check('phone ids are 100 + strip', sd.treatments.map((x) => x.plots.join()).join(' ') === '101 102 150 164' && sd.cells['150'] === 50 && sd.cells['151'] === undefined)
check('labels carry the office plot numbers', plotLabel(sd, 150) === '50' && plotLabel(sd, 164) === '64' && plotLabel(doc, 203) === '203')
check('sync writes the office plot number', officePlot(sd, 150) === 50 && officePlot(sd, '101') === 1 && officePlot(doc, '203') === 203 && officePlot(undefined, 305) === 305)
check('walk is strip order, gaps skipped', assessmentOrder(sd).join() === '101,102,150,164')
check('default walk is serpentine by position', assessmentOrder(doc).join() === '101,201,301,302,202,102,103,203,303')
const rowWalk = trialDocFromOffice({ ...builder, design: { ...builder.design, walkOrder: 'row' } }, lib)
check('row walk goes along each rep band and back', rowWalk.trial.walk === 'row' && assessmentOrder(rowWalk).join() === '101,102,103,203,202,201,301,302,303' && /by row/.test(rowWalk.walkOrders.assessment))
check('one rep, single band', sd.trial.reps === 1 && JSON.stringify(sd.trial.repBands) === JSON.stringify({ '1': [1] }))
check('strip rule and walk text', /strip number/.test(sd.plotIdRule ?? '') && /strip order/.test(sd.walkOrders.assessment))
check('extra sprayed plots join the treatment', plotList({ plots: { '1': 102, '2': 1204 }, extraPlots: [104] }).join() === '102,104,1204')
const outDoc = trialDocFromOffice({ ...builder, design: { ...builder.design, outPlots: [103, 104] }, treatments: [{ ...builder.treatments[2], components: { plots: [103, 201, 302], extraPlots: [104] } }] }, lib)
check('a sprayed plot stays a treatment cell even if listed out', outDoc.cells['103'] === 3 && outDoc.cells['104'] === 3)
const matrixDoc = trialDocFromOffice({ ...builder, design: { ...builder.design, species: [{ n: 1, crop: 'Wheat', variety: 'Rio' }, { n: 2, crop: 'Barley' }] } }, lib)
check('species codes for the map, initials when the office has none', trialDocFromOffice({ ...builder, design: { ...builder.design, species: [{ n: 1, crop: 'Wheat', code: 'W' }, { n: 4, crop: 'Oats imi' }, { n: 19, crop: 'Fescue/Cocksfoot/brome' }] } }, lib).positionCodes?.['4'] === 'OI' && trialDocFromOffice({ ...builder, design: { ...builder.design, species: [{ n: 1, crop: 'Wheat', code: 'W' }, { n: 19, crop: 'Fescue/Cocksfoot/brome' }] } }, lib).positionCodes?.['19'] === 'FCB')
check('sync refresh rebuilds only office trials the phone already holds', (() => {
  const local = { [builder.id]: matrixDoc, 'matong-2026': matrixDoc }
  const fresh = refreshedOfficeDocs(local, [{ ...builder, design: { ...builder.design, species: [{ n: 1, crop: 'Wheat', code: 'W' }] } }, { ...builder, id: '11111111-2222-4333-8444-555555555555' }], lib)
  return fresh.length === 1 && fresh[0].id === builder.id && fresh[0].positionCodes?.['1'] === 'W'
})())
check('species strips become position labels', matrixDoc.positionLabels?.['1'] === 'Wheat' && matrixDoc.positionLabels?.['2'] === 'Barley' && positionLabel(matrixDoc, 302) === 'Barley' && positionLabel(doc, 302) === undefined)
check('normal trials carry no labels', doc.plotLabels === undefined && wd.plotLabels === undefined)
const sp = storedPlotsFrom([{ plot: 50, geojson: { type: 'Polygon', coordinates: [[[146.315, -36.172], [146.31502, -36.172], [146.31502, -36.17189], [146.315, -36.17189], [146.315, -36.172]]] } }], sd)
check('stored polygons re-keyed to phone ids', sp.length === 1 && sp[0].pid === 150)

// --- office extras: timings, documents, site features --------------------------
import { officeDocuments, siteFeaturesFrom, timingKeysOf } from '../src/lib/pullTrials'
check('timingKeysOf: letters in order, A always present', timingKeysOf({ B: {}, A: {} }).join('') === 'AB' && timingKeysOf({ B: {} }).join('') === 'AB' && timingKeysOf({ A: {}, IBS: {}, C: {} }).join(',') === 'A,C,IBS')
const docsOut = officeDocuments([
  { id: 'd1', kind: 'protocol', filename: 'Protocol v2.7.md', storage_path: 'gdrive:abc123', created_at: '2026-12-01T00:00:00Z', parsed: null },
  { id: 'd2', kind: 'report', filename: 'Report.pdf', storage_path: 'org/trial/report.pdf', created_at: '2026-12-05T00:00:00Z', parsed: null },
  { id: 'd3', kind: 'photo', filename: 'Photos (folder)', storage_path: 'gdrive:fold', created_at: '2026-11-01T00:00:00Z', parsed: { drive: { url: 'https://drive.google.com/drive/folders/fold' } } },
])
check('officeDocuments: newest first', docsOut.map((d) => d.id).join() === 'd2,d1,d3')
check('officeDocuments: Drive link from the storage path, bucket docs have no phone link', docsOut[1].url === 'https://drive.google.com/file/d/abc123/view' && docsOut[0].url === null && docsOut[2].url === 'https://drive.google.com/drive/folders/fold')
const feats = siteFeaturesFrom([
  { kind: 'gate', name: 'East gate', geojson: { type: 'Point', coordinates: [146.39, -35.99] } },
  { kind: 'power_line', name: null, geojson: { type: 'LineString', coordinates: [[146.39, -35.99], [146.391, -35.99]] } },
  { kind: 'buffer', name: 'Creek buffer', geojson: { type: 'Polygon', coordinates: [[[146.39, -35.99], [146.391, -35.99], [146.391, -35.991], [146.39, -35.99]]] } },
  { kind: 'note', name: 'empty', geojson: null },
])
check('siteFeaturesFrom: point, line and polygon shapes; null geometry dropped', feats.length === 3 && feats[0].shape === 'point' && feats[0].points[0].lat === -35.99 && feats[1].shape === 'line' && feats[1].points.length === 2 && feats[2].shape === 'polygon')
const withExtras: OfficeTrial = { ...builder, spraying: { ...(builder.spraying ?? {}), timings: { A: { due: '14 Jul' }, B: { due: '18 Aug' }, C: {} } }, documents: [{ id: 'x', kind: 'plan', filename: 'Plan.pdf', storage_path: 'gdrive:p1', parsed: null }], sites: { ...(builder.sites ?? { property: null, town: null, paddock: null, soil: null, lat: null, lng: null }), site_features: [{ kind: 'hazard', name: 'Dam', geojson: { type: 'Point', coordinates: [146.4, -36] } }] } }
const docX = trialDocFromOffice(withExtras, lib)
check('trialDocFromOffice: timingKeys, documents and siteFeatures land on the doc', docX.timingKeys?.join('') === 'ABC' && docX.documents?.[0].filename === 'Plan.pdf' && docX.siteFeatures?.[0].kind === 'hazard')
check('trialDocFromOffice: no extras when the office set none', trialDocFromOffice(builder, lib).timingKeys === undefined || !!builder.spraying?.timings)


// --- mix note units ------------------------------------------------------------
import { mixNote } from '../src/lib/trial'
check('mixNote: dry adjuvant in grams, liquids in mL, timing prefix dropped', mixNote({ n: 2, recipe: 'A: Crucial 1.5 L/ha + AMS 1% w/v', perBatchMl: [27, 18], perBatchUnit: ['mL', 'g'] }) === 'Crucial 27 mL + AMS 18 g')
check('mixNote: granule as stock solution', mixNote({ n: 5, recipe: 'A: Crucial 1.5 L/ha + AMS 1% w/v + Glean 20 g/ha', perBatchMl: [27, 18, 100], perBatchUnit: ['mL', 'g', 'mL stock'] }) === 'Crucial 27 mL + AMS 18 g + Glean 100 mL stock')
check('mixNote: without units everything is mL as before', mixNote({ n: 3, recipe: 'Crucial 3 L/ha + AMS 1% v/v', perBatchMl: [30, 10] }) === 'Crucial 30 mL + AMS 10 mL')

// --- custom layouts ---------------------------------------------------------------
import { siteGrid } from '../src/gps/geo'
const customT: OfficeTrial = { ...builder, design: { ...(builder.design ?? {}), blocksSpec: { columnPitchM: 3 } } }
check('trialDocFromOffice: a blocks layout flags customGeometry', trialDocFromOffice(customT, lib).customGeometry === true && trialDocFromOffice(builder, lib).customGeometry === undefined)
const cornersSite = { pinned: true, corners: { A: { lat: -35.9937, lng: 146.3921, accuracy: 1 }, B: { lat: -35.9937, lng: 146.3925, accuracy: 1 } }, storedPlots: storedPlotsFrom([{ plot: 101, geojson: { type: 'Polygon', coordinates: [[[146.39, -35.99], [146.39002, -35.99], [146.39002, -35.98989], [146.39, -35.98989], [146.39, -35.99]]] } }], doc) }
check('siteGrid: pinned corners win on a standard layout', siteGrid(cornersSite, doc)?.polygons.length === Object.values(doc.cells).filter((c) => typeof c === 'number').length)
check('siteGrid: office plots win on a custom layout', siteGrid(cornersSite, { ...doc, customGeometry: true })?.polygons.length === 1)
check('siteGrid: nothing without pins or plots', siteGrid({ pinned: false, corners: undefined, storedPlots: [] }, doc) === null)

import { timingRepsOf } from '../src/lib/pullTrials'
check('timingRepsOf: blocks named by timing give the reps per timing', JSON.stringify(timingRepsOf({ A: { reps: [1, 2, 3] }, B: { reps: [4, 5, 6] }, repBandsM: {} }, { A: {}, B: {}, C: {} })) === '{"A":[1,2,3],"B":[4,5,6]}')
check('timingRepsOf: null without blocks', timingRepsOf(null, { A: {} }) === null && timingRepsOf({ repBandsM: {} }, { A: {} }) === null)
const blockT: OfficeTrial = { ...builder, design: { ...(builder.design ?? {}), blocksSpec: { A: { reps: [1, 2] }, B: { reps: [3, 4] } } }, spraying: { ...(builder.spraying ?? {}), timings: { A: {}, B: {} } } }
check('trialDocFromOffice: timingReps on the doc', JSON.stringify(trialDocFromOffice(blockT, lib).timingReps) === '{"A":[1,2],"B":[3,4]}')
console.log(`pullTrials: ${passed} checks passed`)
