// photos-to-drive: copy app photos from the private `photos` bucket into
// Google Drive so they sit beside the hand-sorted trial photos and can be
// read by anyone with the Drive folder (including the report tooling).
//
// Runs on a schedule (pg_cron, see migration 016). Each run takes the oldest
// photos without a drive_id, uploads them to
//   <DRIVE_ROOT_FOLDER>/<trial name>/<YYYY-MM-DD>/<Site>_<date>_plot<plot>_T<trt>_<hhmm>.jpg
// and writes the Drive file id back onto the photo row. Failures are kept on
// the row (drive_error) and retried next run. Nothing in the bucket or the
// photos table is ever deleted or renamed.
//
// Auth: the function is called with the project's publishable key (verify_jwt);
// it reads the bucket with the service role and talks to Drive as a Google
// service account whose JSON key is in the GOOGLE_SA_KEY secret. The Drive
// root folder must be shared with the service account's email as editor.
import { createClient } from 'jsr:@supabase/supabase-js@2'

const DRIVE = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name'
const FOLDER = 'application/vnd.google-apps.folder'
const BUDGET_MS = 50_000

function b64url(input: string | ArrayBuffer): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function pemToDer(pem: string): ArrayBuffer {
  const b64 = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')
  const bin = atob(b64); const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}
async function googleToken(sa: { client_email: string; private_key: string }): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claim = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/drive', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claim}`))
  const jwt = `${header}.${claim}.${b64url(sig)}`
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${jwt}` })
  if (!r.ok) throw new Error(`google token ${r.status}: ${await r.text()}`)
  return (await r.json()).access_token as string
}

type Drive = { token: string; folders: Map<string, string> }
async function driveGet(d: Drive, path: string) {
  const r = await fetch(`${DRIVE}${path}`, { headers: { authorization: `Bearer ${d.token}` } })
  if (!r.ok) throw new Error(`drive ${r.status}: ${await r.text()}`)
  return r.json()
}
function q(s: string) { return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") }
async function folderUnder(d: Drive, parent: string, name: string): Promise<string> {
  const k = `${parent}/${name}`
  const hit = d.folders.get(k); if (hit) return hit
  const found = await driveGet(d, `/files?q=${encodeURIComponent(`name = '${q(name)}' and '${parent}' in parents and mimeType = '${FOLDER}' and trashed = false`)}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`)
  let id = found.files?.[0]?.id as string | undefined
  if (!id) {
    const r = await fetch(`${DRIVE}/files?supportsAllDrives=true&fields=id`, { method: 'POST', headers: { authorization: `Bearer ${d.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) })
    if (!r.ok) throw new Error(`drive mkdir ${r.status}: ${await r.text()}`)
    id = (await r.json()).id
  }
  d.folders.set(k, id!); return id!
}
async function upload(d: Drive, parent: string, name: string, description: string, bytes: Uint8Array, mime: string): Promise<string> {
  const boundary = 'agnvet' + crypto.randomUUID()
  const meta = JSON.stringify({ name, parents: [parent], description })
  const head = `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\ncontent-type: ${mime}\r\n\r\n`
  const tail = `\r\n--${boundary}--`
  const body = new Blob([head, bytes, tail])
  const r = await fetch(UPLOAD, { method: 'POST', headers: { authorization: `Bearer ${d.token}`, 'content-type': `multipart/related; boundary=${boundary}` }, body })
  if (!r.ok) throw new Error(`drive upload ${r.status}: ${await r.text()}`)
  return (await r.json()).id as string
}

function localParts(iso: string): { date: string; hhmm: string } {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
  const s = f.format(new Date(iso)) // "2026-10-30 09:41"
  return { date: s.slice(0, 10), hhmm: s.slice(11, 16).replace(':', '') }
}
function safe(s: string) { return s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() }

Deno.serve(async (req) => {
  const started = Date.now()
  const url = new URL(req.url)
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 40), 200)
  const onlyTrial = url.searchParams.get('trial_id')
  const saRaw = Deno.env.get('GOOGLE_SA_KEY'); const root = Deno.env.get('DRIVE_ROOT_FOLDER')
  if (!saRaw || !root) return new Response(JSON.stringify({ error: 'GOOGLE_SA_KEY or DRIVE_ROOT_FOLDER not set' }), { status: 500, headers: { 'content-type': 'application/json' } })
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  let sel = admin.from('photos').select('id,trial_id,plot,storage_path,taken_at,meta').is('drive_id', null).order('taken_at', { ascending: true }).limit(limit)
  if (onlyTrial) sel = sel.eq('trial_id', onlyTrial)
  const { data: photos, error: pe } = await sel
  if (pe) return new Response(JSON.stringify({ error: pe.message }), { status: 500 })
  if (!photos?.length) return new Response(JSON.stringify({ done: 0, remaining: 0 }), { headers: { 'content-type': 'application/json' } })

  const trialIds = [...new Set(photos.map((p) => p.trial_id as string))]
  const { data: trials } = await admin.from('trials').select('id,name,site_id,sites(property,town)').in('id', trialIds)
  const { data: trts } = await admin.from('treatments').select('trial_id,n,components').in('trial_id', trialIds)
  const plotTrt = new Map<string, number>()
  for (const t of trts ?? []) {
    const pl = (t.components as { plots?: unknown })?.plots
    const list = Array.isArray(pl) ? pl : pl && typeof pl === 'object' ? Object.values(pl as Record<string, unknown>) : []
    for (const p of list) plotTrt.set(`${t.trial_id}/${Number(p)}`, t.n as number)
  }
  const tinfo = new Map((trials ?? []).map((t) => {
    const site = (t as unknown as { sites?: { property?: string; town?: string } | null }).sites
    const short = ((site?.property || site?.town || 'Site').split(/\s+/)[0]) as string
    return [t.id as string, { name: t.name as string, short }]
  }))

  const drive: Drive = { token: await googleToken(JSON.parse(saRaw)), folders: new Map() }
  let done = 0, failed = 0
  const errors: Record<string, string> = {}
  for (const p of photos) {
    if (Date.now() - started > BUDGET_MS) break
    try {
      const { data: file, error: de } = await admin.storage.from('photos').download(p.storage_path as string)
      if (de || !file) throw new Error(`storage: ${de?.message ?? 'no object'}`)
      const bytes = new Uint8Array(await file.arrayBuffer())
      const t = tinfo.get(p.trial_id as string) ?? { name: p.trial_id as string, short: 'Site' }
      const { date, hhmm } = localParts(p.taken_at as string)
      const trt = plotTrt.get(`${p.trial_id}/${p.plot}`) ?? (p.meta as { trt?: number } | null)?.trt
      const ext = (p.storage_path as string).split('.').pop()?.toLowerCase() || 'jpg'
      const name = `${safe(t.short)}_${date}_plot${p.plot}${trt != null ? `_T${trt}` : ''}_${hhmm}.${ext}`
      const trialFolder = await folderUnder(drive, root, safe(t.name))
      const dayFolder = await folderUnder(drive, trialFolder, date)
      const desc = `${t.name} · plot ${p.plot}${trt != null ? ` · treatment ${trt}` : ''} · taken ${p.taken_at} · app photo ${p.id} · ${p.storage_path}`
      const driveId = await upload(drive, dayFolder, name, desc, bytes, file.type || 'image/jpeg')
      const { error: ue } = await admin.from('photos').update({ drive_id: driveId, drive_synced_at: new Date().toISOString(), drive_error: null }).eq('id', p.id)
      if (ue) throw new Error(`write back: ${ue.message}`)
      done++
    } catch (e) {
      failed++
      const msg = String((e as Error).message ?? e).slice(0, 500)
      errors[p.id as string] = msg
      await admin.from('photos').update({ drive_error: msg }).eq('id', p.id)
    }
  }
  const { count } = await admin.from('photos').select('id', { count: 'exact', head: true }).is('drive_id', null)
  return new Response(JSON.stringify({ done, failed, remaining: count ?? null, ms: Date.now() - started, errors }), { headers: { 'content-type': 'application/json' } })
})
