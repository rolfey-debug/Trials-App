import type { CellKind, MeasureDef, MeasureLib, TrialDoc } from '../store/types'

export const rowOf = (pid: number) => Math.floor(pid / 100)
export const posOf = (pid: number) => pid % 100

/** What to call a plot on screen: the office's own plot number for a
 * strip-numbered trial, otherwise the phone id (which is the plot number). */
export const plotLabel = (doc: TrialDoc, pid: number) => String(doc.plotLabels?.[pid] ?? pid)
/** The species (or whatever the position stands for) at a plot's position, when the trial has them. */
export const positionLabel = (doc: TrialDoc, pid: number): string | undefined => doc.positionLabels?.[String(posOf(pid))]
export const positionCode = (doc: TrialDoc, pid: number): string | undefined => doc.positionCodes?.[String(posOf(pid))]
/** The plot number the office knows a phone plot id by (see TrialDoc.plotLabels). */
export const officePlot = (doc: Pick<TrialDoc, 'plotLabels'> | undefined, pid: number | string) => doc?.plotLabels?.[String(pid)] ?? Number(pid)

export function repOf(doc: TrialDoc, pid: number): number {
  if (doc.trial.blocking === 'row') {
    // Row-blocked trials (Ringwood): the allocation list is authoritative —
    // bands can share a row (rep 2 rows 6–9 and rep 3 rows 9–12 both use row 9).
    const t = doc.cells[pid]
    if (typeof t === 'number') {
      const i = treatmentByN(doc, t)?.plots.indexOf(pid) ?? -1
      if (i >= 0) return i + 1
    }
    const row = rowOf(pid)
    for (const [rep, band] of Object.entries(doc.trial.repBands)) {
      if (band.includes(row)) return Number(rep)
    }
    return 0
  }
  const pos = posOf(pid)
  for (const [rep, band] of Object.entries(doc.trial.repBands)) {
    if (band.includes(pos)) return Number(rep)
  }
  return 0
}

export const isTreatmentCell = (v: CellKind | undefined): v is number => typeof v === 'number'

/** A plot that can take a score: a treatment plot, or one crossed out on
 * the plan ('out'). Out plots stay in the walk so a bucket weight or a
 * photo can still go on the record; the office keeps them out of the
 * analysis. Spare, skip and reserve cells have nothing to score. */
export const isScorableCell = (v: CellKind | undefined): boolean => typeof v === 'number' || v === 'out'

/** Serpentine assessment order: pos 1 rows 1→12, pos 2 rows 12→1, … treatment and out cells.
 * With trial.walk 'row' the serpentine runs along the rows instead: row 1
 * pos 1→n, row 2 pos n→1, … (101, 102, 103 … then back along the next band). */
export function assessmentOrder(doc: TrialDoc): number[] {
  const { rows, positions } = doc.trial.grid
  const order: number[] = []
  if (doc.trial.walk === 'row') {
    for (let r = 1; r <= rows; r++) {
      let pp = Array.from({ length: positions }, (_, i) => i + 1)
      if (r % 2 === 0) pp = pp.reverse()
      for (const pos of pp) {
        const pid = r * 100 + pos
        if (isScorableCell(doc.cells[pid])) order.push(pid)
      }
    }
    return order
  }
  for (let pos = 1; pos <= positions; pos++) {
    let rr = Array.from({ length: rows }, (_, i) => i + 1)
    if (pos % 2 === 0) rr = rr.reverse()
    for (const r of rr) {
      const pid = r * 100 + pos
      if (isScorableCell(doc.cells[pid])) order.push(pid)
    }
  }
  return order
}

/** Field-day display walk — Rep 1: pos 1 rows 1→12 (T1–12), then pos 2 rows 12→1 (T24…13). */
export function fieldDayStops(doc: TrialDoc): number[] {
  const { rows } = doc.trial.grid
  const stops: number[] = []
  for (let r = 1; r <= rows; r++) stops.push(r * 100 + 1)
  for (let r = rows; r >= 1; r--) stops.push(r * 100 + 2)
  return stops.filter((pid) => isTreatmentCell(doc.cells[pid]))
}

export function treatmentByN(doc: TrialDoc, n: number) {
  return doc.treatments.find((t) => t.n === n)
}

export function plotsByTreatment(doc: TrialDoc): Record<number, number[]> {
  const out: Record<number, number[]> = {}
  for (const [k, v] of Object.entries(doc.cells)) {
    if (typeof v === 'number') (out[v] = out[v] || []).push(Number(k))
  }
  for (const arr of Object.values(out)) arr.sort((a, b) => posOf(a) - posOf(b))
  return out
}

export interface MeasureGroup {
  title: string
  items: MeasureDef[]
}

const UNIT_DISPLAY: Record<string, string> = { '/m2': '/m²' }
export const unitOf = (m: MeasureDef) => UNIT_DISPLAY[m[2]] ?? m[2]

export function measureGroups(lib: MeasureLib): MeasureGroup[] {
  return [
    { title: 'DISEASE — SEVERITY', items: lib.disease },
    { title: 'WEEDS — QUADRAT COUNT', items: lib.weeds },
    { title: 'CROP', items: lib.crop },
  ]
}

export function measureFlat(lib: MeasureLib): Record<string, MeasureDef> {
  const flat: Record<string, MeasureDef> = {}
  for (const g of measureGroups(lib)) for (const m of g.items) flat[m[0]] = m
  return flat
}

/** Value cap while keying scores: % measures cap at 100, counts at 999,
 * LAI at 9.9 (one decimal — see src/lib/lai.ts for the entry scheme). */
export function capFor(m: MeasureDef): number {
  const scale = /^(\d+) to (\d+)$/.exec(m[2])
  if (scale) return Number(scale[2])
  return m[2] === '/m2' || m[2] === '/m²' ? 999 : m[2] === 'GS' ? 99 : m[2] === 'LAI' ? 9.9 : m[2] === 'kg/plot' ? 999.99 : 100
}

/** Decimal places the keypad enters as fixed point: the measure's own
 * setting from the office library, LAI's tenths, else whole numbers. */
export function decimalsFor(m: MeasureDef): number {
  return m[3] ?? (m[2] === 'LAI' ? 1 : m[2] === 'kg/plot' ? 2 : 0)
}

/** Fixed-point keypad: with 2 decimals "7", "8", "5" reads 7.85 — the way a
 * scale display fills from the right. */
export function fixedKeyDigit(cur: number | undefined, d: number, dp: number, cap: number): number {
  const scale = 10 ** dp
  const units = Math.round((cur ?? 0) * scale)
  return Math.min(cap, (units * 10 + d) / scale)
}

export function fixedBackspace(cur: number | undefined, dp: number): number | undefined {
  const scale = 10 ** dp
  const units = Math.round((cur ?? 0) * scale)
  const next = Math.floor(units / 10)
  return next > 0 ? next / scale : undefined
}

/** Score value as the assessor should read it — LAI always shows one decimal. */
export function fmtVal(m: MeasureDef, v: number | undefined): string {
  if (v === undefined) return '–'
  const dp = decimalsFor(m)
  return dp > 0 ? v.toFixed(dp) : String(v)
}

/** Per-batch mixing note for the Mix checklist, derived from recipe + perBatchMl. */
export function mixNote(t: { recipe: string; perBatchMl?: number[]; perBatchUnit?: string[]; n: number }): string {
  if (t.n === 1) return 'Water only — spray first, clean boom'
  if (!t.perBatchMl || t.perBatchMl.length === 0) return 'Base cover at A — see rev. D'
  const unit = (i: number) => t.perBatchUnit?.[i] || 'mL'
  // pair each product fragment of the recipe with its per-batch amount; the
  // timing prefix ("A: ") and any rate text come off the product name
  const parts = t.recipe.replace(/^[A-D]:\s*/, '').split(/\s*\+\s*|;\s*[A-D][^:]*:\s*/).map((s) => s.trim()).filter(Boolean)
  if (parts.length === t.perBatchMl.length) {
    return parts
      .map((p, i) => {
        const name = p
          .replace(/\d+(\.\d+)?\s*(mL\/ha|L\/ha|g\/ha|kg\/ha|%\s*[vw]\/v|%)/gi, '')
          .replace(/\s+/g, ' ')
          .trim()
        return `${name} ${fmtAmt(t.perBatchMl![i], unit(i))}`
      })
      .join(' + ')
  }
  return t.perBatchMl.map((v, i) => fmtAmt(v, unit(i))).join(' + ')
}

const fmtAmt = (v: number, unit: string) => `${+v.toFixed(2)} ${unit}`

/** Batch-volume math from the mixing plan: rate mL/ha ÷ water L/ha × batch L. */
export function perBatchMl(rateMlPerHa: number, waterLPerHa: number, batchL: number): number {
  return +((rateMlPerHa / waterLPerHa) * batchL).toFixed(3)
}
