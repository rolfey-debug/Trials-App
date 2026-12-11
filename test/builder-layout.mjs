/** Builder design step layout: with a signed-in session and an 18-position
 * draft injected, the plot plan and the design advisor must never overlap and
 * the plan row must fit its card. Needs `npm run portal:build` first.
 *   node test/builder-layout.mjs          W=1800 node test/builder-layout.mjs */
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFileSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'
const root = new URL('../portal/dist', import.meta.url).pathname
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' }
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (p === '/') p = '/index.html'
  try { const f = join(root, p); statSync(f); res.setHeader('content-type', MIME[extname(f)] ?? 'application/octet-stream'); res.end(readFileSync(f)) } catch { res.statusCode = 404; res.end('nf') }
})
await new Promise((r) => server.listen(4182, r))
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
const page = await browser.newPage({ viewport: { width: Number(process.env.W || 1320), height: 880 } })
await page.route('**/rest/v1/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
await page.route('**/auth/v1/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
const trts = Array.from({ length: 15 }, (_, i) => ({ n: i + 1, name: i ? `Treatment ${i + 1}` : 'Untreated control', lines: i ? [{ timing: 'A', product: `Product ${i + 1}`, rate: 1, unit: 'L/ha' }] : [] }))
const draft = { name: 'Layout check', season: 2026, trialType: 'plot', crop: 'Wheat', variety: '', sownDate: '', aim: '', clientId: null, siteId: null, protocolId: null, groupId: null,
  design: { type: 'RCBD', reps: 6, seed: 'A7F3', demoRep: false, spare: 3, plotW: 2, plotL: 10, cv: 15, rows: 0, positions: 0 }, treatments: trts, assessments: [] }
await page.addInitScript(({ draft }) => {
  localStorage.setItem('tw.supaSession', JSON.stringify({ access_token: 'x.eyJzdWIiOiJ0ZXN0In0.y', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 86400, user: { id: 'test', email: 't@example.com' } }))
  localStorage.setItem('tw.builderDraft', JSON.stringify(draft))
}, { draft })
await page.goto('http://localhost:4182/')
await page.waitForTimeout(800)
await page.click('text=New trial')
await page.waitForSelector('text=STEP 1 OF')
await page.click('text=Continue →'); await page.waitForTimeout(200)
await page.click('text=Continue →'); await page.waitForTimeout(400)
await page.waitForSelector('text=DESIGN ADVISOR')
const box = async (sel) => page.locator(sel).first().evaluate((el) => { const c = el.closest('div[style*="border-radius: 12px"]') ?? el; const r = c.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width, t: r.top, b: r.bottom } })
const adv = await box('text=DESIGN ADVISOR')
const plan = await box('text=PLOT PLAN')
const design = await box('text=/^DESIGN$/')
const info = await page.locator('text=/rows × .* positions/').first().innerText()
console.log(JSON.stringify({ viewport: page.viewportSize().width, info, advisor: adv, plan, design }))
const beside = plan.r <= adv.l + 1 && design.r <= adv.l + 1
const below = adv.t >= plan.b - 1 && Math.abs(adv.l - plan.l) < 2
const planRow = await page.locator('div:text-is("REP 1")').first().evaluate((el) => { const row = el.parentElement; const box = row.parentElement; return { boxW: box.clientWidth, rowW: row.scrollWidth, lastRight: row.lastElementChild.getBoundingClientRect().right, boxRight: box.getBoundingClientRect().right, cells: row.children.length - 1 } })
const fits = planRow.rowW <= planRow.boxW + 1 && planRow.lastRight <= planRow.boxRight + 1
console.log(JSON.stringify({ beside, below, planRow }))
// under ~700px of card the plan is allowed to scroll sideways; above it must fit
const ok = (beside || below) && (fits || planRow.boxW < 700)
console.log(ok ? `ok: advisor ${beside ? 'beside' : 'below'} the plan, ${planRow.cells} positions ${fits ? 'fit without scrolling' : 'scroll (narrow window)'}` : 'FAIL: advisor overlaps the plan or the plan row scrolls')
await page.screenshot({ path: process.env.SHOT || '/tmp/claude-0/-home-user-Trials-App/9f785223-0bcb-5fce-9ba3-dbebfd5cb462/scratchpad/e2e/design-step.png' })
await browser.close(); server.close()
process.exitCode = ok ? 0 : 1
