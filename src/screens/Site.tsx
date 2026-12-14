import React, { useState } from 'react'
import { C, MONO, SANS } from '../theme'
import { useApp } from '../store/store'
import { Eyebrow, ScreenTitle } from '../components/bits'

const FEATURE_LABEL: Record<string, string> = {
  buffer: 'Buffer', track: 'Track', gate: 'Gate', fence: 'Fence', power_line: 'Power line', water: 'Water',
  photo_point: 'Photo point', weather_station: 'Weather station', soil_sample: 'Soil sample', hazard: 'Hazard', note: 'Note',
}
const featureLabel = (k: string) => FEATURE_LABEL[k] ?? k.replace(/_/g, ' ')

/** Site details (design screen 3c) — cooperator + paddock context; all of it
 * feeds the report's site page. Site features placed in the office planner
 * (buffers, gates, power lines, hazards) show here too, read-only. */
export function Site() {
  const { doc, ts, go, mutTrial } = useApp()
  const [notesOpen, setNotesOpen] = useState(false)

  const kvCard = (pairs: [string, string][], section: 'cooperator' | 'paddock') => (
    <div style={{ background: '#fff', border: `1px solid ${C.hairline}`, borderRadius: 13, padding: '4px 14px', marginBottom: 12 }}>
      {pairs.map(([k, v], i) => (
        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '9px 0', borderBottom: i < pairs.length - 1 ? '1px solid #F0F1F0' : 'none' }}>
          <span style={{ fontSize: 11.5, color: C.muted, flex: 'none' }}>{k}</span>
          <input
            value={v}
            onChange={(e) =>
              mutTrial({ kind: 'site', label: `Site · ${k}` }, (t) => {
                const list = section === 'cooperator' ? t.site.cooperator : t.site.paddock
                const row = list.find((p) => p[0] === k)
                if (row) row[1] = e.target.value
              })
            }
            style={{ fontSize: 12.5, fontWeight: 700, textAlign: 'right', border: 'none', outline: 'none', background: 'transparent', flex: 1, fontFamily: SANS, color: C.ink, padding: 0 }}
          />
        </div>
      ))}
    </div>
  )

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '4px 16px 12px' }}>
      <ScreenTitle title={`Site — ${doc.trial.name.split('—')[0].trim()}`} sub="Cooperator + paddock context — flows straight into the report" />

      <Eyebrow>GPS &amp; PLOT GRID</Eyebrow>
      <div style={{ background: '#fff', border: `1px solid ${ts.site.pinned ? C.green : C.hairline}`, borderRadius: 13, padding: '12px 14px', marginBottom: 12 }}>
        {doc.customGeometry && ts.site.storedPlots?.length ? (
          <>
            <div style={{ fontSize: 13, fontWeight: 700, color: C.greenDark, marginBottom: 3 }}>✓ Plots placed by the office{ts.site.pinned ? ' from your corner pins' : ''}</div>
            <div style={{ font: `500 10.5px ${MONO}`, color: C.grey, marginBottom: 8 }}>
              {ts.site.storedPlots.length} PLOTS{ts.site.storedAt ? ` · PULLED ${ts.site.storedAt.slice(0, 10)}` : ''}{ts.site.pinned && ts.site.corners ? ` · PINS ±${ts.site.corners.A.accuracy.toFixed(1)} M` : ''}
            </div>
            <div style={{ fontSize: 12, color: C.body, lineHeight: 1.5, marginBottom: 8 }}>
              This layout has blocks and alleys the phone's own grid cannot draw, so GPS locating uses the office placement. Re-pinning the corners sends them to the office; it does not redraw the plots here.
            </div>
            <div onClick={() => go('setup')} style={{ fontSize: 12.5, fontWeight: 700, color: C.green, cursor: 'pointer' }}>
              Re-mark the corners ›
            </div>
          </>
        ) : ts.site.pinned && ts.site.corners ? (
          <>
            <div style={{ fontSize: 13, fontWeight: 700, color: C.greenDark, marginBottom: 3 }}>✓ Grid pinned from 2 corners</div>
            <div style={{ font: `500 10.5px ${MONO}`, color: C.grey, marginBottom: 8 }}>
              BEARING {ts.site.bearingDeg}° · FRONT EDGE {ts.site.frontEdgeM} M · A ±{ts.site.corners.A.accuracy.toFixed(1)} M
            </div>
            <div style={{ fontSize: 12, color: C.body, lineHeight: 1.5, marginBottom: 8 }}>
              Plots surface by GPS on the walk — standing in one brings it up in Assess.
            </div>
            <div onClick={() => go('setup')} style={{ fontSize: 12.5, fontWeight: 700, color: C.green, cursor: 'pointer' }}>
              Re-mark the corners ›
            </div>
          </>
        ) : ts.site.storedPlots?.length ? (
          <>
            <div style={{ fontSize: 13, fontWeight: 700, color: C.greenDark, marginBottom: 3 }}>✓ Plot map from the office</div>
            <div style={{ font: `500 10.5px ${MONO}`, color: C.grey, marginBottom: 8 }}>
              {ts.site.storedPlots.length} PLOTS PLACED ON THE SITE PLANNER{ts.site.storedAt ? ` · PULLED ${ts.site.storedAt.slice(0, 10)}` : ''}
            </div>
            <div style={{ fontSize: 12, color: C.body, lineHeight: 1.5, marginBottom: 8 }}>
              Plots surface by GPS from the office placement. Marking the two corners on the ground at pegging replaces it with the surveyed grid.
            </div>
            <div onClick={() => go('setup')} style={{ fontSize: 12.5, fontWeight: 700, color: C.green, cursor: 'pointer' }}>
              Mark the corners on the ground ›
            </div>
          </>
        ) : (
          <>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 3 }}>Grid not pinned yet</div>
            <div style={{ fontSize: 12, color: C.grey, lineHeight: 1.5, marginBottom: 10 }}>
              At the site, stand on the front-left corner of Plot 101 and mark two corners — the phone lays the whole{' '}
              {doc.trial.grid.rows} × {doc.trial.grid.positions} grid from the A→B line. Do it once, at pegging.
            </div>
            <div
              onClick={() => go('setup')}
              style={{ background: C.green, color: '#fff', borderRadius: 10, padding: '11px 0', textAlign: 'center', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
            >
              Map the site — mark corner A
            </div>
          </>
        )}
      </div>

      <Eyebrow>COOPERATOR</Eyebrow>
      {kvCard(ts.site.cooperator, 'cooperator')}

      <Eyebrow>PADDOCK &amp; SOWING</Eyebrow>
      {kvCard(ts.site.paddock, 'paddock')}

      <Eyebrow>FERTILISER &amp; PADDOCK INPUTS</Eyebrow>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 8 }}>
        {ts.site.fert.map((fe, i) => (
          <div key={i} style={{ background: '#fff', border: `1px solid ${C.hairline}`, borderRadius: 11, padding: '10px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{fe.t}</div>
              <div style={{ fontSize: 11, color: C.grey }}>{fe.s}</div>
            </div>
            <span style={{ font: `500 10px ${MONO}`, color: C.muted }}>{fe.d}</span>
          </div>
        ))}
      </div>
      <div
        onClick={() =>
          mutTrial({ kind: 'site', label: 'Fertiliser application added' }, (t) => {
            t.site.fert.push({
              t: 'Urea 60 kg/ha',
              s: 'Draft — confirm rate with grower',
              d: new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }).toUpperCase(),
            })
          })
        }
        style={{ border: `1.5px dashed ${C.disabled}`, borderRadius: 11, padding: 10, textAlign: 'center', fontSize: 12.5, fontWeight: 700, color: C.green, cursor: 'pointer', marginBottom: 12 }}
      >
        ＋ Add application
      </div>

      {doc.siteFeatures && doc.siteFeatures.length > 0 && (
        <>
          <Eyebrow>ON THE OFFICE MAP</Eyebrow>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 12 }}>
            {doc.siteFeatures.map((f, i) => (
              <div key={i} style={{ background: '#fff', border: `1px solid ${f.kind === 'hazard' || f.kind === 'power_line' ? C.burnt : C.hairline}`, borderRadius: 11, padding: '9px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: f.kind === 'hazard' || f.kind === 'power_line' ? C.burntDark : C.ink }}>{f.name || featureLabel(f.kind)}</div>
                  <div style={{ fontSize: 11, color: C.grey }}>{featureLabel(f.kind)} · {f.shape}{f.shape === 'point' ? ` · ${f.points[0].lat.toFixed(5)}, ${f.points[0].lng.toFixed(5)}` : ` · ${f.points.length} points`}</div>
                </div>
                <span style={{ font: `500 10px ${MONO}`, color: C.muted, flex: 'none' }}>{f.kind === 'hazard' || f.kind === 'power_line' ? 'WHS' : 'MAP'}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <Eyebrow>SITE NOTES</Eyebrow>
      {notesOpen ? (
        <textarea
          autoFocus
          defaultValue={ts.site.notes}
          onBlur={(e) => {
            mutTrial({ kind: 'site', label: 'Site notes' }, (t) => void (t.site.notes = e.target.value))
            setNotesOpen(false)
          }}
          style={{
            width: '100%', boxSizing: 'border-box', background: '#fff', border: `1.5px solid ${C.green}`, borderRadius: 13,
            padding: '11px 14px', fontSize: 12.5, color: C.body, lineHeight: 1.55, fontFamily: SANS, minHeight: 90, outline: 'none', resize: 'vertical',
          }}
        />
      ) : (
        <div
          onClick={() => setNotesOpen(true)}
          style={{ background: '#fff', border: `1px solid ${C.hairline}`, borderRadius: 13, padding: '11px 14px', fontSize: 12.5, color: C.body, lineHeight: 1.55, cursor: 'text' }}
        >
          {ts.site.notes || 'Tap to add site notes…'}
        </div>
      )}
    </div>
  )
}
