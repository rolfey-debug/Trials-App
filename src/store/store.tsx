import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { AppState, Screen, SyncItem, TrialDoc, TrialState } from './types'
import { idb } from './idb'
import { FLUTRI_ID, MATONG_ID, RINGWOOD_ID, flutriDoc, flutriTrialState, matongDoc, ringwoodDoc, ringwoodTrialState, seedState } from './seed'
import { logout as backendLogout, pushToBackend, refreshOfficeTrials, savedSession, uploadPendingPhotos } from '../lib/backend'

interface StoreCtx {
  st: AppState
  doc: TrialDoc
  ts: TrialState
  ready: boolean
  go: (s: Screen) => void
  /** Mutate app state; when label given, the mutation is queued for portal sync. */
  mut: (sync: { kind: SyncItem['kind']; label: string } | null, fn: (draft: AppState) => void) => void
  /** Mutate the active trial's state slice. */
  mutTrial: (sync: { kind: SyncItem['kind']; label: string } | null, fn: (ts: TrialState, draft: AppState) => void) => void
  syncNow: () => void
  resetDemo: () => void
  signOut: () => void
}

const Ctx = createContext<StoreCtx | null>(null)

export function useApp(): StoreCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useApp outside provider')
  return c
}

let syncId = 1000

/** How long after the last queued change an online, signed-in phone pushes by itself. */
export const AUTO_SYNC_MS = 20_000

/** Additive in-place upgrades for state persisted by older app versions —
 * never touches scored data.
 *  1. Installs that predate Ringwood get the trial injected (and its old
 *     placeholder stub dropped).
 *  2. Measures added to the seed after an install's first run are merged into
 *     the stored trial docs (an install otherwise keeps the measure library it
 *     was born with — LAI shipped invisible to existing phones this way). */
function upgrade(saved: AppState): AppState {
  const next = structuredClone(saved)
  let changed = false

  // Assessment rounds (Oct 2026): older installs scored one round only.
  for (const ts of Object.values(next.trialState)) {
    if (ts.round === undefined) {
      ts.round = 1
      ts.rounds = ts.rounds ?? {}
      changed = true
    }
  }

  if (!next.trials[RINGWOOD_ID]) {
    next.trials[RINGWOOD_ID] = ringwoodDoc()
    next.trialState[RINGWOOD_ID] = ringwoodTrialState()
    next.otherTrials = next.otherTrials.filter((t) => !/ringwood/i.test(t.name))
    changed = true
  }

  if (!next.trials[FLUTRI_ID]) {
    next.trials[FLUTRI_ID] = flutriDoc()
    next.trialState[FLUTRI_ID] = flutriTrialState()
    changed = true
  }

  // One-off field correction (8 Oct 2026): the first flutriafol walk went up
  // the Scepter strip, so the scores saved against 201/202 belong on 102/103.
  // Guarded to that morning's entry window and an empty target, so it is a
  // no-op on every other install and never clobbers real Beckom scores.
  const flutriFix = next.trialState[FLUTRI_ID]
  if (flutriFix) {
    const inWindow = (t: number) => t >= Date.parse('2026-10-08T00:30:00Z') && t <= Date.parse('2026-10-08T00:50:00Z')
    for (const [from, to] of [[201, 102], [202, 103]] as const) {
      const sc = flutriFix.scores[from]
      if (sc && inWindow(sc.ts) && !flutriFix.scores[to]) {
        flutriFix.scores[to] = sc
        delete flutriFix.scores[from]
        changed = true
      }
    }
  }

  const freshDocs: Array<[string, TrialDoc]> = [
    [MATONG_ID, matongDoc()],
    [RINGWOOD_ID, ringwoodDoc()],
    [FLUTRI_ID, flutriDoc()],
  ]
  const groups = ['disease', 'weeds', 'crop'] as const
  for (const [id, fresh] of freshDocs) {
    const cur = next.trials[id]
    if (!cur) continue
    for (const g of groups) {
      const have = new Set(cur.measures[g].map((m) => m[0]))
      for (const m of fresh.measures[g]) {
        if (!have.has(m[0])) {
          cur.measures[g].push(m)
          changed = true
        }
      }
    }
  }

  return changed ? next : saved
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [st, setSt] = useState<AppState | null>(null)
  const persistTimer = useRef<number | undefined>(undefined)
  const stRef = useRef<AppState | null>(null)
  stRef.current = st

  // boot: hydrate from IndexedDB, else seed
  useEffect(() => {
    let alive = true
    idb
      .getState<AppState>()
      .then((saved) => {
        if (!alive) return
        if (saved && saved.schema === 1) setSt(upgrade(saved))
        else setSt(seedState())
      })
      .catch(() => setSt(seedState()))
    return () => {
      alive = false
    }
  }, [])

  // write-through persistence (local first — the phone is the primary store)
  useEffect(() => {
    if (!st) return
    window.clearTimeout(persistTimer.current)
    persistTimer.current = window.setTimeout(() => {
      idb.putState(st).catch(() => {})
    }, 150)
  }, [st])

  const mut = useCallback<StoreCtx['mut']>((sync, fn) => {
    setSt((prev) => {
      if (!prev) return prev
      const draft = structuredClone(prev)
      fn(draft)
      if (sync) draft.syncQueue = [...draft.syncQueue, { id: syncId++, kind: sync.kind, label: sync.label, ts: Date.now(), synced: false }]
      return draft
    })
  }, [])

  const mutTrial = useCallback<StoreCtx['mutTrial']>(
    (sync, fn) => {
      mut(sync, (draft) => {
        const ts = draft.trialState[draft.activeTrialId]
        if (ts) fn(ts, draft)
      })
    },
    [mut]
  )

  const go = useCallback((s: Screen) => mut(null, (d) => void (d.screen = s)), [mut])

  const syncNow = useCallback(() => {
    // Local queue drains when online (local copy stays authoritative); when a
    // Supabase session exists the same data is pushed upstream — idempotent
    // upserts, so repeat pushes after offline stretches are safe.
    const cur = stRef.current
    if (!cur || !navigator.onLine) return
    void pushToBackend(cur)
      .then((res) => {
        // the pegged corners that reached the office stop travelling until they move
        const ids = Object.keys(res.pegged)
        if (!ids.length) return
        mut(null, (d) => {
          for (const id of ids) {
            const ts = d.trialState[id]
            if (ts) ts.site.pegsPushedKey = res.pegged[id]
          }
        })
      })
      .catch(() => false)
    // photo files ride up after the rows; successful ids get flagged so the
    // next sync only carries what's new
    void uploadPendingPhotos(cur)
      .then((ids) => {
        if (!ids.length) return
        const up = new Set(ids)
        mut(null, (d) => {
          for (const ts of Object.values(d.trialState))
            for (const p of ts.photos) if (up.has(p.id)) p.uploaded = true
        })
      })
      .catch(() => {})
    // trial layouts come back down: an office change to a trial this phone
    // holds (species codes, a re-ordered matrix, measures) replaces the
    // TrialDoc only — scores, photos and surveyed corners stay put
    void refreshOfficeTrials(cur)
      .then((fresh) => {
        if (!fresh.length) return
        mut(null, (d) => {
          for (const f of fresh) {
            if (!d.trials[f.doc.id]) continue
            d.trials[f.doc.id] = f.doc
            const ts = d.trialState[f.doc.id]
            if (ts && f.plots.length) {
              ts.site.storedPlots = f.plots
              ts.site.storedAt = new Date().toISOString()
            }
          }
        })
      })
      .catch(() => {})
    mut(null, (d) => {
      d.syncQueue = d.syncQueue.map((q) => ({ ...q, synced: true }))
      d.lastSyncTs = Date.now()
    })
  }, [mut])

  // Sync without being asked: when the phone comes back online, and a little
  // after anything that queued a sync item while online. Storage → Sync now
  // still works the same; this just means a day's scoring reaches the office
  // without anyone remembering to press it. Nothing here blocks field work:
  // every push is best-effort and the local copy stays authoritative.
  const autoTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    const onOnline = () => {
      if (savedSession()) syncNow()
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [syncNow])
  const pending = st?.syncQueue.filter((q) => !q.synced).length ?? 0
  useEffect(() => {
    if (!pending || !navigator.onLine || !savedSession()) return
    window.clearTimeout(autoTimer.current)
    autoTimer.current = window.setTimeout(syncNow, AUTO_SYNC_MS)
    return () => window.clearTimeout(autoTimer.current)
  }, [pending, syncNow])

  const resetDemo = useCallback(() => {
    idb.clearPhotos().catch(() => {})
    const fresh = seedState()
    fresh.screen = 'storage'
    const ts = fresh.trialState[fresh.activeTrialId]
    ts.scores = {}
    ts.photos = []
    ts.assessIdx = 0
    ts.issues = []
    ts.mixDone = {}
    ts.sprDone = {}
    fresh.syncQueue = []
    fresh.session = { email: 'andrewrolfe@agnvet.com.au', name: 'A. Rolfe', role: 'admin' }
    setSt(fresh)
  }, [])

  const signOut = useCallback(() => {
    backendLogout()
    mut(null, (d) => void ((d.session = { ...d.session, email: null }), (d.screen = 'login')))
  }, [mut])

  const value = useMemo<StoreCtx | null>(() => {
    if (!st) return null
    const doc = st.trials[st.activeTrialId]
    const ts = st.trialState[st.activeTrialId]
    return { st, doc, ts, ready: true, go, mut, mutTrial, syncNow, resetDemo, signOut }
  }, [st, go, mut, mutTrial, syncNow, resetDemo, signOut])

  if (!value) return null
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
