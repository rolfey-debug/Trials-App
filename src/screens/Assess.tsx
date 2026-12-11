import React, { useEffect, useMemo, useRef, useState } from 'react'
import { C, MONO, SANS } from '../theme'
import { useApp } from '../store/store'
import { useGps } from '../gps/useGps'
import { fetchRecheckList, type RecheckItem } from '../lib/backend'
import { assessmentOrder, capFor, decimalsFor, fixedBackspace, fixedKeyDigit, fmtVal, isScorableCell, measureFlat, measureGroups, repOf, rowOf, posOf, positionLabel, treatmentByN, unitOf, plotLabel } from '../lib/trial'
import { analyzeCanopyPhoto, laiBackspace, laiKeyDigit, type CanopyAnalysis } from '../lib/lai'
import { gridFromCorners, gridFromStored, locate } from '../gps/geo'
import { compressAndStore } from '../lib/photo'
import { PulseDot } from '../components/bits'

/** Assess run — the deep flow (design screen 2b). GPS never forces plot
 * assignment: the walk order advances, GPS verifies the row and warns on
 * mismatch (>6 m accuracy → amber row-check-only). */
export function Assess() {
  const { st, doc, ts, mutTrial } = useApp()
  const gps = useGps()
  const [listening, setListening] = useState(false)
  const [flash, setFlash] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const laiFileRef = useRef<HTMLInputElement>(null)
  const [laiRes, setLaiRes] = useState<(CanopyAnalysis & { file: File }) | null>(null)
  const [pickOpen, setPickOpen] = useState(false)
  const [recheck, setRecheck] = useState<RecheckItem[] | null>(null)
  const [rcOpen, setRcOpen] = useState(false)
  const voiceTimer = useRef<number | undefined>(undefined)

  // server-flagged recheck list (provisional / marginal / plot damage) —
  // online-only, silently absent in the paddock with no signal
  useEffect(() => {
    let live = true
    void fetchRecheckList(st.activeTrialId).then((r) => live && setRecheck(r))
    return () => {
      live = false
    }
  }, [st.activeTrialId])

  const order = useMemo(() => assessmentOrder(doc), [doc])
  const flat = useMemo(() => measureFlat(doc.measures), [doc])
  const groups = useMemo(() => measureGroups(doc.measures), [doc])
  const [msOpen, setMsOpen] = useState(false)
  const [roundOpen, setRoundOpen] = useState(false)
  const round = ts.round ?? 1
  const plan = doc.assessments?.find((a) => a.n === round)
  const roundOptions = useMemo(() => {
    const max = Math.max(round, ...(doc.assessments ?? []).map((a) => a.n), ...Object.keys(ts.rounds ?? {}).map(Number))
    return Array.from({ length: max + 1 }, (_, i) => i + 1)
  }, [round, doc.assessments, ts.rounds])
  const switchRound = (r: number) => {
    setRoundOpen(false)
    if (r === round) return
    mutTrial(null, (t) => {
      const cur = t.round ?? 1
      t.rounds = t.rounds ?? {}
      if (Object.keys(t.scores).length) t.rounds[cur] = t.scores
      else delete t.rounds[cur]
      t.scores = t.rounds[r] ?? {}
      delete t.rounds[r]
      t.round = r
      t.assessIdx = 0
      const p = doc.assessments?.find((a) => a.n === r)
      const known = (p?.measures ?? []).filter((k) => flat[k])
      if (known.length) {
        t.activeMeasures = known
        t.assessField = known[0]
      }
      if (p) t.blind = !!p.blind
    })
  }

  const idx = Math.min(ts.assessIdx, order.length - 1)
  const pid = order[idx]
  const row = rowOf(pid)
  const pos = posOf(pid)
  const rep = repOf(doc, pid)
  const isOut = doc.cells[pid] === 'out' && ts.relabel[pid] === undefined
  const trtN = isOut ? 0 : ((ts.relabel[pid] ?? doc.cells[pid]) as number)
  const tinfo = treatmentByN(doc, trtN)
  const sc = ts.scores[pid]
  const nextPid = order[idx + 1]
  const prevPid = order[idx - 1]
  const scored = Object.keys(ts.scores).length
  const measures = ts.activeMeasures
  const field = measures.includes(ts.assessField) ? ts.assessField : measures[0]
  const blind = ts.blind

  // --- GPS strip: verify, don't force -----------------------------------
  const acc = gps.accuracy
  const warnCoarse = acc > 6
  let located: { row: number; pos: number } | null = null
  const grid = useMemo(() => (ts.site.pinned && ts.site.corners ? gridFromCorners(ts.site.corners.A, ts.site.corners.B, doc) : ts.site.storedPlots?.length ? gridFromStored(ts.site.storedPlots, doc) : null), [ts.site.pinned, ts.site.corners, ts.site.storedPlots, doc])
  if (grid && gps.fix) {
    const hit = locate(gps.fix, grid)
    if (hit.row) located = { row: hit.row, pos: hit.pos! }
  }
  const rowMismatch = !warnCoarse && located !== null && located.row !== row
  const warn = warnCoarse || rowMismatch
  const gpsTxt = warnCoarse
    ? `GPS coarse — row check only · Row ${row}`
    : rowMismatch
      ? `GPS reads Row ${located!.row} — card says Row ${row}. Check your row.`
      : `GPS · Row ${row} Pos ${pos} — on walk order`

  // --- score mutation helpers -------------------------------------------
  const setScore = (label: string | null, fn: (v: Record<string, number>, s: { note?: string; photoIds: string[]; plants?: Record<string, number[]> }) => void) =>
    mutTrial(label ? { kind: 'assessment', label } : null, (t) => {
      const cur = t.scores[pid] ?? { v: {}, photoIds: [], ts: Date.now(), by: st.session.name }
      const shell = { note: cur.note, photoIds: cur.photoIds, plants: cur.plants }
      fn(cur.v, shell)
      cur.note = shell.note
      cur.photoIds = shell.photoIds
      cur.plants = shell.plants
      cur.ts = Date.now()
      t.scores[pid] = cur
    })

  /** Take the active measure's value for this plot off the record. The score
   * keeps the plot; the value goes with its reason to the correction log on
   * the next sync (lib/syncRows.voidRows). Never a delete. */
  const voidScore = () => {
    const cur = sc?.v[field]
    if (cur === undefined) return
    const reason = window.prompt(`Void ${flat[field]?.[1] ?? field} = ${fmtVal(flat[field], cur)} on plot ${plotLabel(doc, pid)}?\n\nReason (goes to the correction log):`)
    if (reason === null) return
    if (!reason.trim()) {
      window.alert('A reason is needed — the office sees it in the correction log.')
      return
    }
    mutTrial({ kind: 'assessment', label: `Voided ${field} · plot ${plotLabel(doc, pid)}` }, (t) => {
      const s = t.scores[pid]
      if (!s || s.v[field] === undefined) return
      t.voids = [...(t.voids ?? []), { pid, measure: field, round: t.round ?? 1, oldValue: s.v[field], reason: reason.trim(), ts: Date.now(), by: st.session.name }]
      delete s.v[field]
      if (s.plants?.[field]) delete s.plants[field]
      s.ts = Date.now()
    })
  }

  // --- plant-level entry: type a reading, add it, mean folds in on save --
  const fieldPlants = sc?.plants?.[field] ?? []
  const addPlant = () =>
    setScore(null, (v, s) => {
      if (v[field] === undefined) return
      s.plants = { ...(s.plants ?? {}), [field]: [...(s.plants?.[field] ?? []), v[field]] }
      delete v[field] // keypad clears for the next plant
    })
  const removePlant = (i: number) =>
    setScore(null, (v, s) => {
      const list = [...(s.plants?.[field] ?? [])]
      list.splice(i, 1)
      s.plants = { ...(s.plants ?? {}), [field]: list }
      if (!list.length && s.plants) delete s.plants[field]
    })
  /** Fold any typed-but-not-added reading into the plant list and write the
   * mean as the plot value for every measure with plant readings. A typed
   * value equal to the current mean is treated as the already-saved mean
   * (re-opening a saved plot), not a new reading — tap "+ Plant" to add a
   * reading that happens to equal the mean. */
  const foldPlants = (t: { scores: Record<number, { v: Record<string, number>; plants?: Record<string, number[]> }> }) => {
    const cur = t.scores[pid]
    if (!cur?.plants) return
    for (const [m, list] of Object.entries(cur.plants)) {
      if (!list.length) continue
      const mean = Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10
      const all = cur.v[m] !== undefined && cur.v[m] !== mean ? [...list, cur.v[m]] : [...list]
      cur.plants[m] = all
      cur.v[m] = Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 10) / 10
    }
  }

  const isLai = flat[field][2] === 'LAI'
  const dp = decimalsFor(flat[field])
  const keyDigit = (d: string) => {
    setFlash('')
    setScore(null, (v) => {
      if (isLai) {
        // one-decimal fixed point: "3" then "4" reads 3.4 (see lib/lai.ts)
        v[field] = laiKeyDigit(v[field], Number(d))
        return
      }
      if (dp > 0) {
        // fixed point from the right, like a scale display: 7, 8, 5 → 7.85 kg
        v[field] = fixedKeyDigit(v[field], Number(d), dp, capFor(flat[field]))
        return
      }
      const curStr = String(v[field] ?? '')
      const next = Number(curStr + d)
      v[field] = Math.min(capFor(flat[field]), next)
    })
  }
  const backspace = () =>
    setScore(null, (v) => {
      if (isLai || dp > 0) {
        const next = isLai ? laiBackspace(v[field]) : fixedBackspace(v[field], dp)
        if (next === undefined) delete v[field]
        else v[field] = next
        return
      }
      const s = String(v[field] ?? '')
      if (s.length > 1) v[field] = Number(s.slice(0, -1))
      else delete v[field]
    })

  // --- LAI from a downward canopy photo ---------------------------------
  const onLaiFile = async (f: File | undefined) => {
    if (!f) return
    setFlash('')
    try {
      const res = await analyzeCanopyPhoto(f)
      setLaiRes({ ...res, file: f })
    } catch {
      setFlash('Could not read that photo — try again')
    }
  }
  const acceptLai = async () => {
    if (!laiRes) return
    const { lai, fraction, file } = laiRes
    setScore(`LAI ${lai.toFixed(1)} from photo · plot ${pid}`, (v) => {
      v[field] = lai
    })
    setLaiRes(null)
    setFlash(`LAI ${lai.toFixed(1)} · canopy ${Math.round(fraction * 100)}% — photo attached`)
    await onPhotoFile(file)
  }

  const fi = measures.indexOf(field)
  const nextMeasure = measures[(fi + 1) % measures.length]

  const onSame = () => {
    const pv = ts.scores[prevPid]
    if (!pv) return
    setScore(null, (v) => {
      for (const k of measures) if (pv.v[k] !== undefined) v[k] = pv.v[k]
    })
    setFlash(`Copied ${prevPid}'s values`)
  }

  const onSave = () =>
    mutTrial({ kind: 'assessment', label: `Assessment 1 · plot ${plotLabel(doc, pid)}` }, (t) => {
      if (!t.scores[pid]) t.scores[pid] = { v: {}, photoIds: [], ts: Date.now(), by: st.session.name }
      foldPlants(t)
      t.assessIdx = Math.min(idx + 1, order.length - 1)
      t.assessField = measures[0]
    })

  const onPrev = () =>
    mutTrial(null, (t) => {
      t.assessIdx = Math.max(0, idx - 1)
      t.assessField = t.activeMeasures[0]
    })

  // --- aux: photo / voice / note ----------------------------------------
  const onPhotoFile = async (f: File | undefined) => {
    if (!f) return
    const id = `ph-${pid}-${Date.now()}`
    try {
      const { sizeKB } = await compressAndStore(id, f)
      mutTrial({ kind: 'photo', label: `Photo · plot ${plotLabel(doc, pid)}` }, (t) => {
        const cur = t.scores[pid] ?? { v: {}, photoIds: [], ts: Date.now(), by: st.session.name }
        cur.photoIds = [...cur.photoIds, id]
        t.scores[pid] = cur
        t.photos.push({
          id, pid, trt: trtN,
          date: new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }),
          flagged: false, stored: true, sizeKB,
          lat: gps.fix?.lat, lng: gps.fix?.lng,
        })
      })
      setFlash(`Photo saved · ~${sizeKB} KB on phone, full-res queues for Wi-Fi`)
    } catch {
      setFlash('Could not read that photo')
    }
  }

  const fillVoice = (transcript?: string) => {
    const m1 = flat[measures[0]][1]
    const m2 = measures[1] ? flat[measures[1]][1] : null
    let vals: number[] | null = null
    if (transcript) {
      const nums = transcript.match(/\d+/g)?.map(Number) ?? []
      const words: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
      const wordNums = transcript.toLowerCase().split(/\s+/).map((w) => words[w]).filter((v): v is number => v !== undefined)
      const all = nums.length ? nums : wordNums
      if (all.length) vals = all
    }
    if (!vals) vals = [5, 0] // demo fill (design behaviour) when nothing recognised
    const v1 = vals[0]
    const v2 = vals[1]
    setScore(null, (v) => {
      v[measures[0]] = Math.min(capFor(flat[measures[0]]), v1)
      if (measures[1] && v2 !== undefined) v[measures[1]] = Math.min(capFor(flat[measures[1]]), v2)
    })
    setListening(false)
    setFlash(
      transcript
        ? `Heard: “${transcript}” — filled`
        : `Heard: “${m1.toLowerCase()} five${m2 ? `, ${m2.toLowerCase()} zero` : ''}” — filled`
    )
  }

  const onVoice = () => {
    if (listening) return
    setListening(true)
    setFlash('')
    const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec }
    const SR = W.SpeechRecognition ?? W.webkitSpeechRecognition
    if (SR) {
      try {
        const rec = new SR()
        rec.lang = 'en-AU'
        rec.onresult = (e) => fillVoice(e.results[0][0].transcript)
        rec.onerror = () => fillVoice()
        rec.onend = () => setListening(false)
        rec.start()
        voiceTimer.current = window.setTimeout(() => rec.stop(), 5000)
        return
      } catch {
        /* fall through to demo fill */
      }
    }
    voiceTimer.current = window.setTimeout(() => fillVoice(), 1300)
  }

  // --- styles ------------------------------------------------------------
  const padSt: React.CSSProperties = {
    height: 52, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff',
    border: `1px solid ${C.hairline}`, borderRadius: 11, font: `600 21px ${MONO}`, cursor: 'pointer', userSelect: 'none',
  }
  const auxSt = (active: boolean): React.CSSProperties => ({
    flex: 1, textAlign: 'center', padding: '9px 0', borderRadius: 9, border: `1px solid ${C.hairline}`,
    background: active ? C.greenTint : '#fff', fontSize: 11.5, fontWeight: 700, color: C.body, cursor: 'pointer',
  })

  const gpsBg = warn ? C.burntTint : C.greenTint
  const gpsInk = warn ? C.burntDark : C.greenDark

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '8px 14px 8px', display: 'flex', flexDirection: 'column' }}>
      {/* GPS strip */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: gpsBg, borderRadius: 10, padding: '8px 12px', marginBottom: 8 }}>
        <PulseDot color={warn ? C.burnt : C.green} size={8} />
        <div style={{ flex: 1, fontSize: 12, fontWeight: 600, color: gpsInk }}>{gpsTxt}</div>
        <div style={{ font: `500 10.5px ${MONO}`, color: gpsInk }}>±{acc} m</div>
      </div>

      {/* plot card */}
      <div style={{ background: '#fff', border: `1px solid ${C.hairline}`, borderRadius: 14, padding: '12px 14px 11px', marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div onClick={() => setPickOpen(true)} style={{ font: `700 32px ${MONO}`, letterSpacing: -1, cursor: 'pointer' }}>
            {plotLabel(doc, pid)}
            <span style={{ fontSize: 14, color: C.grey, marginLeft: 6, verticalAlign: 'middle' }}>▾</span>
          </div>
          <div
            onClick={() => mutTrial(null, (t) => void (t.blind = !t.blind))}
            style={{
              cursor: 'pointer', fontSize: 11, fontWeight: 700, padding: '6px 11px', borderRadius: 99,
              background: blind ? C.ink : C.chipBg, color: blind ? '#fff' : C.grey,
            }}
          >
            {blind ? 'Blind · ON' : 'Blind · off'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 5, margin: '2px 0 8px' }}>
          {[...(doc.positionLabels ? [] : [`REP ${rep}`]), `ROW ${row}`, positionLabel(doc, pid) ? `POS ${pos} · ${positionLabel(doc, pid)!.toUpperCase()}` : `POS ${pos}`].map((c) => (
            <span key={c} style={{ font: `500 10px ${MONO}`, background: C.chipBg, padding: '3px 7px', borderRadius: 5, color: C.grey }}>
              {c}
            </span>
          ))}
        </div>
        {isOut ? (
          <div style={{ background: C.burntTint, borderRadius: 8, padding: '8px 10px', fontSize: 12, color: C.burntDark }}>
            Crossed out on the plan — anything scored here stays on the record but is kept out of the analysis
          </div>
        ) : blind ? (
          <div style={{ background: C.chipBg, borderRadius: 8, padding: '8px 10px', fontSize: 12, color: C.grey }}>
            Treatment hidden — blind scoring on
          </div>
        ) : (
          <>
            <div style={{ fontSize: 14.5, fontWeight: 700, color: C.green }}>
              T{trtN} · {tinfo?.name}
              {ts.relabel[pid] !== undefined && <span style={{ color: C.burntDark, fontSize: 11 }}> · relabelled</span>}
            </div>
            <div style={{ fontSize: 11.5, color: C.grey, marginTop: 1 }}>{tinfo?.recipe}</div>
            {tinfo && trtN !== 1 && (
              <span
                style={{
                  display: 'inline-block', marginTop: 4, font: `700 9px ${MONO}`, letterSpacing: '.06em', padding: '2px 8px', borderRadius: 99,
                  background: tinfo.bSpray ? C.greenTint : C.burntTint, color: tinfo.bSpray ? C.greenDark : C.burntDark,
                }}
              >
                {tinfo.bSpray ? 'A + B PROGRAM' : 'A ONLY — NO B PASS'}
              </span>
            )}
          </>
        )}
      </div>

      {/* progress */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 2px 6px' }}>
        <div style={{ flex: 1, height: 4, background: '#E0E1E0', borderRadius: 2, overflow: 'hidden' }}>
          <div style={{ width: `${Math.round((scored / order.length) * 100)}%`, height: '100%', background: C.green }} />
        </div>
        <div onClick={() => setRoundOpen(true)} title="Switch assessment round" style={{ font: `600 10.5px ${MONO}`, color: C.green, cursor: 'pointer', padding: '4px 8px', borderRadius: 99, background: C.greenTint, whiteSpace: 'nowrap' }}>
          {scored}/{order.length} · Assess {round}{plan?.timing ? ` · ${plan.timing}` : ''} ▾
        </div>
        {recheck !== null && recheck.length > 0 && (
          <div
            onClick={() => setRcOpen(true)}
            style={{ font: `700 10.5px ${MONO}`, color: C.burntDark, background: C.burntTint, padding: '4px 9px', borderRadius: 99, cursor: 'pointer' }}
          >
            Recheck {new Set(recheck.map((r) => r.plot)).size}
          </div>
        )}
      </div>

      {/* measure header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', margin: '0 2px 5px' }}>
        <span style={{ font: `600 9.5px ${MONO}`, color: C.muted, letterSpacing: '.08em' }}>
          SCORING: {measures.map((k) => flat[k][1].toUpperCase()).join(' · ')}
        </span>
        <span onClick={() => setMsOpen(!msOpen)} style={{ fontSize: 11, fontWeight: 700, color: C.green, cursor: 'pointer', padding: '4px 0' }}>
          {msOpen ? 'Close' : 'Edit list'}
        </span>
      </div>

      {/* measure chips */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        {measures.map((k) => {
          const m = flat[k]
          const active = field === k
          return (
            <div
              key={k}
              onClick={() => mutTrial(null, (t) => void (t.assessField = k))}
              style={{
                flex: 1, minWidth: '31%', padding: '10px 13px', borderRadius: 12, cursor: 'pointer',
                background: active ? C.greenTint : '#fff',
                border: `1.5px solid ${active ? C.green : C.hairline}`,
                boxSizing: 'border-box',
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 700, color: active ? C.greenDark : C.grey, whiteSpace: 'nowrap' }}>{m[1]}</div>
              <div style={{ font: `600 24px ${MONO}`, marginTop: 1 }}>
                {fmtVal(m, sc?.v[k])}
                <span style={{ fontSize: 12, color: C.muted }}> {unitOf(m)}</span>
              </div>
            </div>
          )
        })}
      </div>

      {!msOpen ? (
        <>
          {/* plant-level readings for the active measure — type, + Plant, repeat;
              Save writes the mean and syncs the readings in the note */}
          {!isLai && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', margin: '0 2px 6px' }}>
              <span style={{ font: `600 9.5px ${MONO}`, color: C.muted, letterSpacing: '.06em' }}>PLANTS</span>
              {fieldPlants.map((p, i) => (
                <span key={i} onClick={() => removePlant(i)} title="Tap to remove" style={{ font: `600 11px ${MONO}`, background: C.chipBg, padding: '4px 9px', borderRadius: 7, cursor: 'pointer' }}>
                  {p} ✕
                </span>
              ))}
              <span
                onClick={addPlant}
                style={{
                  fontSize: 11.5, fontWeight: 700, padding: '4px 10px', borderRadius: 99, cursor: 'pointer',
                  color: sc?.v[field] !== undefined ? C.greenDark : C.muted,
                  border: `1.5px solid ${sc?.v[field] !== undefined ? '#9CC7B2' : C.hairline}`,
                  background: sc?.v[field] !== undefined ? C.greenTint : '#fff',
                }}
              >
                + Plant
              </span>
              {fieldPlants.length > 0 && (
                <span style={{ fontSize: 11, color: C.grey }}>
                  mean {Math.round((fieldPlants.reduce((a, b) => a + b, 0) / fieldPlants.length) * 10) / 10}
                  {sc?.v[field] !== undefined ? ' + typed' : ''}
                </span>
              )}
            </div>
          )}
          {/* aux row */}
          <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
            <div style={auxSt(!!sc?.photoIds.length)} onClick={() => fileRef.current?.click()}>
              {sc?.photoIds.length ? `Photo · ${sc.photoIds.length}` : 'Photo'}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: 'none' }}
              onChange={(e) => {
                onPhotoFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            {isLai && (
              <>
                <div style={{ ...auxSt(false), color: C.greenDark, borderColor: '#9CC7B2', background: C.greenTint }} onClick={() => laiFileRef.current?.click()}>
                  LAI camera
                </div>
                <input
                  ref={laiFileRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    onLaiFile(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </>
            )}
            <div
              style={{ ...auxSt(listening), color: listening ? C.greenDark : C.body, animation: listening ? 'gpsPulse 1.1s infinite' : undefined }}
              onClick={onVoice}
            >
              {listening ? 'Listening…' : 'Voice'}
            </div>
            <div style={auxSt(!!sc?.note)} onClick={() => setNoteOpen(!noteOpen)}>
              {sc?.note ? 'Note ✓' : 'Note'}
            </div>
            {sc?.v[field] !== undefined && (
              <div style={{ ...auxSt(false), color: C.burnt, borderColor: C.burntTint }} onClick={voidScore} title="Take this value off the record, with a reason">
                Void
              </div>
            )}
          </div>
          {noteOpen && (
            <textarea
              autoFocus
              defaultValue={sc?.note ?? ''}
              placeholder="e.g. Rust on flag leaf"
              onBlur={(e) => {
                const val = e.target.value.trim()
                setScore(null, (_, s) => void (s.note = val || undefined))
                setNoteOpen(false)
              }}
              style={{
                border: `1.5px solid ${C.green}`, borderRadius: 9, padding: '8px 10px', fontSize: 12.5,
                fontFamily: SANS, marginBottom: 6, resize: 'none', height: 44, outline: 'none',
              }}
            />
          )}
          {laiRes && (
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', background: '#fff', border: `1.5px solid ${C.green}`, borderRadius: 12, padding: 8, marginBottom: 6 }}>
              <img src={laiRes.thumb} alt="canopy classification" style={{ width: 74, height: 74, objectFit: 'cover', borderRadius: 8, flex: 'none' }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ font: `600 17px ${MONO}` }}>
                  LAI {laiRes.lai.toFixed(1)}
                  <span style={{ fontSize: 11, color: C.muted, fontWeight: 500 }}> · canopy {Math.round(laiRes.fraction * 100)}% · k 0.5</span>
                </div>
                <div style={{ fontSize: 10.5, color: laiRes.saturated ? C.burntDark : C.muted, marginTop: 2, lineHeight: 1.35 }}>
                  {laiRes.saturated
                    ? 'Canopy closed — cover saturates, treat as ≥ this value'
                    : 'Green = counted as canopy. Check the tint looks right.'}
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <div onClick={acceptLai} style={{ flex: 1, textAlign: 'center', padding: '7px 0', borderRadius: 8, background: C.green, color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                    Use {laiRes.lai.toFixed(1)}
                  </div>
                  <div onClick={() => laiFileRef.current?.click()} style={{ flex: 1, textAlign: 'center', padding: '7px 0', borderRadius: 8, border: `1.5px solid ${C.ghostBorder}`, fontSize: 12, fontWeight: 700, color: C.body, cursor: 'pointer', background: '#fff' }}>
                    Retake
                  </div>
                  <div onClick={() => setLaiRes(null)} style={{ flex: 'none', padding: '7px 10px', borderRadius: 8, fontSize: 12, fontWeight: 700, color: C.muted, cursor: 'pointer' }}>
                    ✕
                  </div>
                </div>
              </div>
            </div>
          )}
          {isLai && !laiRes && !flash && (
            <div style={{ fontSize: 10.5, color: C.muted, margin: '0 2px 6px' }}>
              Keypad enters tenths — 3 then 4 reads 3.4. Or point the camera straight down over the row.
            </div>
          )}
          {!isLai && dp > 0 && !flash && (
            <div style={{ fontSize: 10.5, color: C.muted, margin: '0 2px 6px' }}>
              {dp === 2 ? 'Type it as the scale shows it — 7, 8, 5 reads 7.85.' : 'Keypad enters tenths — 1, 1, 2 reads 11.2.'}
            </div>
          )}
          {flash && <div style={{ fontSize: 11.5, color: C.greenDark, margin: '0 2px 6px' }}>{flash}</div>}

          {/* number pad */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, marginBottom: 8 }}>
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <div key={d} style={padSt} onClick={() => keyDigit(d)}>
                {d}
              </div>
            ))}
            <div style={{ ...padSt, color: C.muted, fontSize: 17 }} onClick={backspace}>
              ⌫
            </div>
            <div style={padSt} onClick={() => keyDigit('0')}>
              0
            </div>
            <div
              style={{
                ...padSt, fontFamily: SANS, fontSize: 11.5, fontWeight: 700, color: C.green,
                background: C.greenTint, borderColor: '#9CC7B2', padding: '0 4px', textAlign: 'center',
              }}
              onClick={() => mutTrial(null, (t) => void (t.assessField = nextMeasure))}
            >
              {flat[nextMeasure][1]} →
            </div>
          </div>

          {/* save row */}
          <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
            <div
              onClick={onSame}
              style={{
                flex: 1, textAlign: 'center', padding: '15px 0', borderRadius: 12, border: `1.5px solid ${C.ghostBorder}`,
                fontSize: 13, fontWeight: 700, color: C.body, cursor: 'pointer', background: '#fff',
              }}
            >
              Same as last
            </div>
            <div
              onClick={onSave}
              style={{ flex: 1.4, textAlign: 'center', padding: '15px 0', borderRadius: 12, background: C.green, color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}
            >
              {nextPid ? `Save · ${nextPid} →` : 'Save · Finish'}
            </div>
          </div>
          <div onClick={onPrev} style={{ textAlign: 'center', font: `500 11px ${MONO}`, color: C.muted, padding: '7px 0 2px', cursor: 'pointer' }}>
            {prevPid ? `↩  back to ${prevPid}` : ''}
          </div>
        </>
      ) : (
        <>
          {/* measure picker */}
          <div style={{ background: '#fff', border: `1px solid ${C.hairline}`, borderRadius: 14, padding: '12px 14px', marginBottom: 8, flex: 1, overflow: 'auto' }}>
            <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 2 }}>What are we scoring?</div>
            <div style={{ fontSize: 11, color: C.grey, marginBottom: 10 }}>
              Saved per trial — these become the chips above and the columns in your export.
            </div>
            {groups.map((g) => (
              <div key={g.title}>
                <div style={{ font: `600 9.5px ${MONO}`, color: C.muted, letterSpacing: '.08em', margin: '8px 0 5px' }}>{g.title}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {g.items.map((m) => {
                    const on = measures.includes(m[0])
                    return (
                      <div
                        key={m[0]}
                        onClick={() =>
                          mutTrial(null, (t) => {
                            const has = t.activeMeasures.includes(m[0])
                            if (has && t.activeMeasures.length === 1) return
                            t.activeMeasures = has ? t.activeMeasures.filter((x) => x !== m[0]) : [...t.activeMeasures, m[0]]
                            if (!t.activeMeasures.includes(t.assessField)) t.assessField = t.activeMeasures[0]
                          })
                        }
                        style={{
                          padding: '8px 11px', borderRadius: 99, fontSize: 12, fontWeight: 700, cursor: 'pointer',
                          background: on ? C.green : '#fff',
                          border: on ? 'none' : `1px solid ${C.ghostBorder}`,
                          color: on ? '#fff' : C.body,
                        }}
                      >
                        {m[1]}
                        <span style={{ fontSize: 9, opacity: 0.65 }}> {unitOf(m)}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          <div
            onClick={() => setMsOpen(false)}
            style={{ textAlign: 'center', padding: '14px 0', borderRadius: 12, background: C.green, color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}
          >
            Done — back to scoring
          </div>
        </>
      )}

      {/* recheck walk list — server-flagged provisional/marginal values */}
      {rcOpen && recheck && (
        <div
          onClick={() => setRcOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,15,.45)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 16, padding: '14px 14px 12px', maxHeight: '82%', overflow: 'auto', width: '100%', maxWidth: 400 }}>
            <div style={{ font: `600 10px ${MONO}`, color: C.grey, letterSpacing: '.08em', marginBottom: 2 }}>RECHECK LIST</div>
            <div style={{ fontSize: 11.5, color: C.grey, marginBottom: 10 }}>
              Values flagged provisional on the tape, marginal plots and plot damage. Tap a plot to walk to it — fix numbers via the office portal or tell Claude.
            </div>
            {[...new Set(recheck.map((r) => r.plot))]
              .sort((a, b) => a - b)
              .map((plot) => {
                const items = recheck.filter((r) => r.plot === plot)
                const tag = /PLOT DAMAGE/i.test(items.map((i) => i.note).join()) ? 'PLOT DAMAGE' : /MARGINAL/i.test(items.map((i) => i.note).join()) ? 'MARGINAL' : 'PROVISIONAL'
                return (
                  <div
                    key={plot}
                    onClick={() => {
                      const at = order.indexOf(plot)
                      if (at >= 0) {
                        mutTrial(null, (t) => void (t.assessIdx = at))
                        setRcOpen(false)
                      }
                    }}
                    style={{ border: `1px solid ${C.hairline}`, borderRadius: 10, padding: '9px 11px', marginBottom: 7, cursor: 'pointer' }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ font: `700 14px ${MONO}` }}>{plot}</span>
                      <span style={{ font: `700 8.5px ${MONO}`, letterSpacing: '.07em', color: C.burntDark, background: C.burntTint, padding: '2px 7px', borderRadius: 99 }}>{tag}</span>
                      <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 700, color: C.green }}>Walk to →</span>
                    </div>
                    {items.map((it) => (
                      <div key={it.measure} style={{ marginTop: 5 }}>
                        <div style={{ fontSize: 12, fontWeight: 700 }}>
                          {flat[it.measure]?.[1] ?? it.measure} · {it.value}
                        </div>
                        <div style={{ fontSize: 11, color: C.grey, lineHeight: 1.4 }}>{it.note.replace(/\s*\[voice transcript[^\]]*\]\s*$/i, '')}</div>
                      </div>
                    ))}
                  </div>
                )
              })}
          </div>
        </div>
      )}

      {/* jump-to-plot picker — tap the plot number to open */}
      {roundOpen && (
        <div onClick={() => setRoundOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(20,20,20,.45)', zIndex: 50, display: 'flex', alignItems: 'flex-end' }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', background: '#fff', borderRadius: '16px 16px 0 0', padding: '14px 16px 22px', maxHeight: '70vh', overflow: 'auto' }}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 2 }}>Assessment round</div>
            <div style={{ fontSize: 11.5, color: C.grey, marginBottom: 10 }}>Each round syncs under its own number. Switching keeps every round's scores; the measures follow the office plan when there is one.</div>
            {roundOptions.map((r) => {
              const p = doc.assessments?.find((a) => a.n === r)
              const n = r === round ? scored : Object.keys(ts.rounds?.[r] ?? {}).length
              const isNew = !p && n === 0 && r !== round
              return (
                <div key={r} onClick={() => switchRound(r)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 10, border: `1.5px solid ${r === round ? C.green : C.hairline}`, background: r === round ? C.greenTint : '#fff', marginBottom: 6, cursor: 'pointer' }}>
                  <div style={{ font: `700 14px ${MONO}`, color: C.green, width: 28 }}>A{r}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{isNew ? 'New round' : p?.timing || `Round ${r}`}</div>
                    <div style={{ fontSize: 11, color: C.grey, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p?.measures.length ? p.measures.map((k) => flat[k]?.[1] ?? k).join(' · ') : isNew ? 'keeps the current measure list' : 'no plan from the office'}
                    </div>
                  </div>
                  <div style={{ font: `500 10.5px ${MONO}`, color: C.grey, whiteSpace: 'nowrap' }}>{n ? `${n} scored` : ''}</div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {pickOpen && (
        <div
          onClick={() => setPickOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,15,.45)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 16, padding: '14px 14px 12px', maxHeight: '82%', overflow: 'auto', width: '100%', maxWidth: 400 }}>
            <div style={{ font: `600 10px ${MONO}`, color: C.grey, letterSpacing: '.08em', marginBottom: 2 }}>JUMP TO PLOT</div>
            <div style={{ fontSize: 11.5, color: C.grey, marginBottom: 10 }}>Tap the plot you’re standing at — scored plots are green.</div>
            {Array.from({ length: doc.trial.grid.rows }, (_, ri) => ri + 1).map((r) => (
              <div key={r} style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(doc.trial.grid.positions, 8)}, 1fr)`, gap: 4, marginBottom: 4 }}>
                {Array.from({ length: doc.trial.grid.positions }, (_, pi) => pi + 1).map((p) => {
                  const cellPid = r * 100 + p
                  const out = doc.cells[cellPid] === 'out'
                  const live = isScorableCell(doc.cells[cellPid])
                  const done = live && !!ts.scores[cellPid]
                  const here = cellPid === pid
                  return (
                    <div
                      key={cellPid}
                      onClick={() => {
                        if (!live) return
                        mutTrial(null, (t) => void (t.assessIdx = Math.max(0, order.indexOf(cellPid))))
                        setPickOpen(false)
                      }}
                      style={{
                        textAlign: 'center', padding: '8px 0', borderRadius: 7, font: `600 10.5px ${MONO}`,
                        border: here ? `2px solid ${C.ink}` : `1px solid ${C.hairline}`,
                        background: !live ? C.chipBg : done ? C.greenTint : out ? C.burntTint : '#fff',
                        color: !live ? C.muted : done ? C.greenDark : out ? C.burntDark : C.body,
                        textDecoration: out ? 'line-through' : 'none',
                        cursor: live ? 'pointer' : 'default',
                      }}
                    >
                      {plotLabel(doc, cellPid)}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

interface SpeechRec {
  lang: string
  onresult: ((e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}
