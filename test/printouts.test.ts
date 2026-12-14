/** Printouts: treatment-line parsing across record shapes, mixing maths,
 * serpentine walk order and the HTML carrying the right facts. */
import { agreementHtml, assessmentSheetHtml, batchFor, growerInfoHtml, scaledBatchL, standardPlotCount, harvestDayRecordHtml, harvestLabelsHtml, harvestRecordHtml, sampleRegisterHtml, whsPackHtml, normaliseUnit, plotSignsHtml, productInBatch, serpentine, sprayPlanHtml, timingsOf, treatmentLines, trialPlanHtml, type PlanData } from '../portal/src/lib/printouts'
import type { LiveTrial, MeasureDef, TreatmentRow } from '../portal/src/lib/db'

let passed = 0
function check(name: string, cond: boolean) {
  if (!cond) {
    console.error('FAIL', name)
    process.exitCode = 1
  } else {
    passed++
  }
}
const near = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol

// --- treatment lines from the three record shapes ---------------------------
const builder: TreatmentRow = { n: 2, name: 'Prosaro then Aviator', recipe: 'A: Prosaro 300 mL/ha · B: Aviator Xpro 500 mL/ha', b_spray: true, components: { plots: [102, 203, 301], plotsByRep: { '1': 102, '2': 203, '3': 301 }, lines: [{ timing: 'A', product: 'Prosaro 420 SC', rate: 300, unit: 'mL/ha' }, { timing: 'B', product: 'Aviator Xpro', rate: 500, unit: 'mL/ha', exp: false }] } }
const matong: TreatmentRow = { n: 3, name: 'Aviator Xpro', recipe: 'A: Aviator Xpro 500 ml/ha · B: Soprano 500 125 ml/ha', b_spray: true, components: { plots: [205, 906], A: [{ product: 'Aviator Xpro', rate: 500, unit: 'ml/ha' }], B: [{ product: 'Soprano 500', rate: 125, unit: 'ml/ha' }] } }
const ringwood: TreatmentRow = { n: 4, name: 'Aviator Xpro', recipe: 'Aviator Xpro 500 mL/ha', b_spray: true, components: { plots: [102, 902, 1002], aTiming: 'Aviator Xpro 500 ml', bTiming: 'Soprano 500 125 ml' } }
const recipeOnly: TreatmentRow = { n: 5, name: 'Mix', recipe: 'A: Prosaro 300 mL/ha + Hasten 1 L/ha · B: Opus 500 g/ha', b_spray: true, components: { plots: [103] } }
const untreated: TreatmentRow = { n: 1, name: 'Untreated', recipe: 'Untreated', b_spray: false, components: { plots: [101, 202, 303] } }

const bl = treatmentLines(builder)
check('builder lines pass through', bl.length === 2 && bl[0].product === 'Prosaro 420 SC' && bl[1].timing === 'B')
const ml = treatmentLines(matong)
check('timing arrays become lines with normalised units', ml.length === 2 && ml[0].unit === 'mL/ha' && ml[1].product === 'Soprano 500' && ml[1].rate === 125)
const rl = treatmentLines(ringwood)
check('aTiming strings without /ha stay product-only', rl.length === 2 && rl[0].product === 'Aviator Xpro 500 ml' && rl[0].rate === null && rl[1].timing === 'B')
const ro = treatmentLines(recipeOnly)
check('recipe string parsed per timing and product', ro.length === 3 && ro[0].product === 'Prosaro' && ro[0].rate === 300 && ro[1].product === 'Hasten' && ro[1].unit === 'L/ha' && ro[2].timing === 'B' && ro[2].unit === 'g/ha')
check('untreated has no lines', treatmentLines(untreated).length === 0)
check('timings union', timingsOf([untreated, builder, matong]).join() === 'A,B')
check('unit normalisation', normaliseUnit('ml/ha') === 'mL/ha' && normaliseUnit('KG/HA') === 'kg/ha' && normaliseUnit('%') === '% v/v')

// --- mixing maths ------------------------------------------------------------
const b = batchFor({ waterRateLPerHa: 100, plotAreaM2: 24, plots: 3, overage: 0.3 })
check('240 mL per 24 m² plot at 100 L/ha', near(b.perPlotMl, 240))
check('batch 3 plots + 30% = 0.936 L', near(b.batchL, 0.936, 0.001))
check('batch area ha', near(b.batchHa, 0.00936, 1e-6))
const p = productInBatch({ timing: 'A', product: 'x', rate: 500, unit: 'mL/ha' }, b)
check('500 mL/ha → 4.68 mL in the batch', p !== null && near(p.amount, 4.68, 0.001) && p.unit === 'mL')
const l = productInBatch({ timing: 'A', product: 'x', rate: 1, unit: 'L/ha' }, b)
check('1 L/ha → 9.36 mL', l !== null && near(l.amount, 9.36, 0.001))
const g = productInBatch({ timing: 'A', product: 'x', rate: 500, unit: 'g/ha' }, b)
check('500 g/ha → 4.68 g', g !== null && near(g.amount, 4.68, 0.001) && g.unit === 'g')
const v = productInBatch({ timing: 'A', product: 'BS1000', rate: 0.1, unit: '% v/v' }, b)
check('0.1 % v/v of 0.936 L → 0.936 mL', v !== null && near(v.amount, 0.936, 0.001))
const h = productInBatch({ timing: 'A', product: 'x', rate: 200, unit: 'mL/100 L' }, b)
check('200 mL/100 L → 1.872 mL', h !== null && near(h.amount, 1.872, 0.001))
check('no rate → null', productInBatch({ timing: 'A', product: 'x', rate: null, unit: 'mL/ha' }, b) === null)

// --- serpentine --------------------------------------------------------------
check('serpentine order', serpentine([101, 102, 201, 202, 301, 302]).join() === '101,201,301,302,202,102')

// --- HTML carries the facts -------------------------------------------------
const trial: LiveTrial = {
  id: 't', site_id: 's', name: 'Test Trial <2027>', season: 2027, status: 'draft', trial_type: 'plot', crop: 'Wheat', variety: 'Scepter', sown_date: '2027-05-01', aim: 'See what works.',
  design: { type: 'RCBD', reps: 3, grid: { rows: 3, positions: 3 }, plot: { widthM: 2, lengthM: 12, areaM2: 24 }, notes: ['note one'] },
  spraying: { waterRateLPerHa: 100, timings: { A: { due: 'GS31' } } },
  site: { id: 's', property: 'Glenview', town: 'Matong', lat: null, lng: null, boundary_geojson: null, planned: true },
  client: { name: 'G. Hamilton', contact: null }, layout: null, scores: 0, plotsScored: 0, sprayTicks: 0, lastActivity: null,
}
const measures = new Map<string, MeasureDef>([
  ['rust_plot', { key: 'rust_plot', label: 'Stripe rust % whole plot', rating: 'pct_severity', unit: '%', target: 'PUCCST', part: 'plot', sample: null, higher_better: false, min: 0, max: 100, decimals: 1, group_key: 'disease', canonical: null, note: null, taxa: { scientific: 'Puccinia striiformis', common: 'stripe rust', kind: 'pathogen' } }],
])
const d: PlanData = { trial, treatments: [untreated, builder, matong], assessments: [{ n: 1, timing: 'GS39', measures: ['rust_plot', 'vigour'], blind: true }], measures }
const plan = trialPlanHtml(d)
check('plan escapes the name', plan.includes('Test Trial &lt;2027&gt;') && !plan.includes('<2027>'))
check('plan lists treatments, EPPO code and notes', plan.includes('Prosaro 420 SC') && plan.includes('PUCCST') && plan.includes('note one') && plan.includes('G. Hamilton'))
check('plan grid has 9 cells', (plan.match(/class="cell"/g) ?? []).length === 9)
// a hand-set batch: product follows the batch's area, overage is reported
const fixed = batchFor({ waterRateLPerHa: 100, plotAreaM2: 24, plots: 6, overage: 0.3, batchL: 1.9 })
check('fixed batch keeps the hand-set volume', fixed.batchL === 1.9 && fixed.fixed)
check('fixed batch area = L ÷ L/ha', Math.abs(fixed.batchHa - 0.019) < 1e-9)
check('fixed batch reports its real overage (1.9 L over 1.44 L needed ≈ 32%)', Math.abs(fixed.overage - (1.9 / 1.44 - 1)) < 1e-9)
check('product in a fixed batch: 1.5 L/ha → 28.5 mL', Math.abs(productInBatch({ timing: 'A', product: 'x', rate: 1.5, unit: 'L/ha' }, fixed)!.amount - 28.5) < 1e-9)
check('dry adjuvant: AMS 1% w/v in a 1.8 L bottle is 18 g', (() => { const r = productInBatch({ timing: 'A', product: 'AMS', rate: 1, unit: '% w/v' }, batchFor({ waterRateLPerHa: 100, plotAreaM2: 24, plots: 6, overage: 0, batchL: 1.8 })); return r?.unit === 'g' && Math.abs(r.amount - 18) < 1e-9 })())
check('liquid adjuvant: Hasten 1% v/v in a 1.8 L bottle is 18 mL', (() => { const r = productInBatch({ timing: 'A', product: 'Hasten', rate: 1, unit: '% v/v' }, batchFor({ waterRateLPerHa: 100, plotAreaM2: 24, plots: 6, overage: 0, batchL: 1.8 })); return r?.unit === 'mL' && Math.abs(r.amount - 18) < 1e-9 })())
check('normaliseUnit reads % w/v', normaliseUnit('% W/V') === '% w/v')
check('plot maths unchanged when no batch is set', !batchFor({ waterRateLPerHa: 100, plotAreaM2: 24, plots: 6, overage: 0.3, batchL: null }).fixed)
check('scaledBatchL: same plot count keeps the batch', scaledBatchL(1.9, 6, 6) === 1.9)
check('scaledBatchL: an extra plot scales to the nearest 0.1 L', scaledBatchL(1.9, 7, 6) === 2.2)
check('standardPlotCount: the common count wins', standardPlotCount([6, 6, 7, 6, 5]) === 6 && standardPlotCount([]) === 0)
const sprayFixed = sprayPlanHtml(d, { timing: 'B', waterRateLPerHa: 100, overage: 0.3, batchL: 1.9 })
check('spray plan prints the hand-set batch and says so', sprayFixed.includes('1.9 L') && sprayFixed.includes('set in the office'))

const spray = sprayPlanHtml(d, { timing: 'B', waterRateLPerHa: 100, overage: 0.3 })
check('spray plan B lists both sprayed treatments and not the untreated', spray.includes('Soprano 500') && spray.includes('Aviator Xpro') && spray.includes('Not sprayed at B: T1 Untreated'))
check('spray plan B amount for Soprano 125 mL/ha over 2 plots + 30%', spray.includes('0.78 mL'))
const signs = plotSignsHtml(d, { size: 'a6', repOneOnly: false, blind: false })
check('8 plot signs over 2 sheets', (signs.match(/class="sign"/g) ?? []).length === 8 && (signs.match(/class="sheet a6"/g) ?? []).length === 2)
const rep1 = plotSignsHtml(d, { size: 'a5', repOneOnly: true, blind: true })
check('rep 1 only, blind: 3 signs without names', (rep1.match(/class="sign"/g) ?? []).length === 3 && !rep1.includes('Prosaro'))
const sheet = assessmentSheetHtml(d, d.assessments[0])
check('sheet has a row per plot in walk order and blank trt when blind', (sheet.match(/<tr><td class="mono"><b>\d+<\/b><\/td><td class="mono"><\/td>/g) ?? []).length === 8 && sheet.includes('Stripe rust % whole plot'))


// --- draft grower documents and WHS pack -------------------------------------
const expTrt: TreatmentRow = { n: 4, name: 'AGV-X31', recipe: 'B: AGV-X31 1.5 L/ha (EXP)', b_spray: true, components: { plots: [104], lines: [{ timing: 'B', product: 'AGV-X31', rate: 1.5, unit: 'L/ha', exp: true }] } }
const dd = { ...d, treatments: [untreated, builder, expTrt], features: [{ kind: 'power_line', name: 'SWER line' }, { kind: 'gate', name: 'Front gate' }, { kind: 'hazard', name: 'Old well' }], applicators: [{ name: 'A. Rolfe', role: 'admin' }] }
const ag = agreementHtml(dd)
check('agreement is marked draft and names the parties', ag.includes('DRAFT WORDING') && ag.includes('G. Hamilton') && ag.includes('AGnVET Services'))
check('agreement carries the unregistered product clause', ag.includes('AGV-X31') && ag.includes('must not enter the food or feed chain') && ag.includes('research permit'))
check('agreement without EXP products says so', agreementHtml({ ...dd, treatments: [untreated, builder] }).includes('No unregistered or experimental products'))
const gi = growerInfoHtml(dd)
check('grower sheet lists timings and the EXP warning', gi.includes('Application A') && gi.includes('Application B') && gi.includes('cannot be sold or fed'))
const whs = whsPackHtml(dd)
check('WHS pack has five pages', (whs.match(/class="page"/g) ?? []).length === 5)
check('WHS pack lists the drawn power line, gate and hazard', whs.includes('SWER line') && whs.includes('Front gate') && whs.includes('Hazard area: Old well'))
check('WHS register lists products with EXP status', whs.includes('Prosaro 420 SC') && whs.includes('unregistered, research permit'))
check('WHS accreditation lists applicators', whs.includes('A. Rolfe'))
check('WHS emergency plan has 000 and the poisons line', whs.includes('000') && whs.includes('13 11 26'))
const imp = treatmentLines({ n: 15, name: 'Sakura + Syrexon 1300', recipe: 'A (IBS): Sakura 118 g/ha + B (EPE/Post): Syrexon 1300 mL/ha', b_spray: true, components: { A: 'Sakura 118 g/ha', B: 'Syrexon 1300 mL/ha', plots: [105, 602, 1006] } as never })
check('imported A/B strings give one line per timing', imp.length === 2 && imp[0].timing === 'A' && imp[0].product === 'Sakura' && imp[0].rate === 118 && imp[1].timing === 'B' && imp[1].product === 'Syrexon' && imp[1].rate === 1300)
const rec = treatmentLines({ n: 15, name: 'x', recipe: 'A (IBS): Sakura 118 g/ha + B (EPE/Post): Syrexon 1300 mL/ha', b_spray: true, components: { plots: [1] } })
check('labelled recipe parses by timing', rec.length === 2 && rec[1].timing === 'B' && rec[1].product === 'Syrexon')

// --- harvest labels ----------------------------------------------------------
const hl = harvestLabelsHtml(d, { blind: false })
check('one label per treatment plot, one sheet of 8', (hl.match(/class="hl"/g) ?? []).length === 8 && (hl.match(/class="hsheet"/g) ?? []).length === 1)
check('labels in harvester (serpentine) order', hl.indexOf('>101<') < hl.indexOf('>301<') && hl.indexOf('>301<') < hl.indexOf('>202<') && hl.indexOf('>202<') < hl.indexOf('>102<'))
check('label carries treatment, rep, count and boxes', hl.includes('Prosaro then Aviator') && hl.includes('rep 2') && hl.includes('1 of 8') && hl.includes('BUCKET kg') && hl.includes('24 m² harvested'))
const hlx = harvestLabelsHtml({ ...d, treatments: [{ ...untreated, components: { ...untreated.components, extraPlots: [104] } }] }, { blind: false })
check('extra sprayed plots get a label', (hlx.match(/class="hl"/g) ?? []).length === 4 && hlx.includes('extra plot'))
const hlp = harvestLabelsHtml(d, { blind: false, order: 'plot' })
check('plot-number order on request', hlp.indexOf('>101<') < hlp.indexOf('>102<') && hlp.indexOf('>102<') < hlp.indexOf('>202<') && hlp.indexOf('>203<') < hlp.indexOf('>301<') && hlp.indexOf('>301<') < hlp.indexOf('>906<'))
check('strip-numbered plots run in plot order', serpentine([3, 1, 2]).join() === '1,2,3' && serpentine([]).length === 0)
const hlb = harvestLabelsHtml(d, { blind: true })
check('blind labels show no treatment', !hlb.includes('Prosaro') && hlb.includes('>101<'))

// --- harvest records ---------------------------------------------------------
const hr = harvestRecordHtml(d)
check('harvest record: one row per plot in harvester order with the columns', (hr.match(/<tr><td class="mono muted">/g) ?? []).length === 8 && hr.includes('Bucket kg') && hr.includes('Moisture %') && hr.indexOf('>101<') < hr.indexOf('>301<'))
const sr = sampleRegisterHtml(d)
check('sample register: one row per plot, plot order', (sr.match(/<td style="height:20px">/g) ?? []).length === 8 && sr.includes('Bag #') && sr.indexOf('>101<') < sr.indexOf('>102<'))
const hd = harvestDayRecordHtml(d)
check('harvest day record carries plot count and checks', hd.includes('All 8 plots harvested') && hd.includes('Cut width') && hd.includes('Moisture meter'))
const sheetX = assessmentSheetHtml({ ...d, treatments: [{ ...untreated, components: { ...untreated.components, extraPlots: [104] } }] }, { n: 4, timing: 'Harvest', measures: ['rust_plot'], blind: false })
check('assessment sheet lists extra sprayed plots', sheetX.includes('<b>104</b>'))
console.log(`printouts: ${passed} checks passed`)
