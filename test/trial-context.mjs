/** The trial picked on one screen follows to the others: pick in Results,
 * see it in the sidebar chip, in Harvest and in Plans & signs; the dashboard
 * row sets it too. REST calls are mocked with two trials, so this runs
 * offline against a built portal (`npm run portal:build`). */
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
await new Promise((r) => server.listen(4184, r))
let passed = 0
const check = (n, c) => { if (!c) { console.error('FAIL', n); process.exitCode = 1 } else { console.log('ok', n); passed++ } }
const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const trial = (id, name, scores) => ({ id, site_id: null, client_id: null, approved_by: null, group_id: null, protocol_id: null, name, season: 2026, status: 'active', trial_type: 'plot', crop: 'Wheat', variety: null, sown_date: null, aim: null, design: { type: 'RCBD', reps: 3 }, spraying: null, layout: null, sites: null, clients: null })
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.route('**/rest/v1/**', (r) => {
  const u = new URL(r.request().url())
  const t = u.pathname.split('/rest/v1/')[1]
  let body = '[]'
  if (t === 'trials') body = JSON.stringify([trial(A, 'Alpha Wheat Fungicide 2026'), trial(B, 'Bravo Canola Pre-em 2026')])
  if (t === 'trial_activity') body = JSON.stringify([{ trial_id: A, scores: 10, plots_scored: 5, spray_ticks: 0, last_activity: null, last_sync: null }, { trial_id: B, scores: 0, plots_scored: 0, spray_ticks: 0, last_activity: null, last_sync: null }])
  r.fulfill({ status: 200, contentType: 'application/json', body })
})
await page.route('**/auth/v1/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
await page.addInitScript(() => localStorage.setItem('tw.supaSession', JSON.stringify({ access_token: 'x.eyJzdWIiOiJ0ZXN0In0.y', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 86400, user: { id: 'test', email: 't@example.com' } })))
await page.goto('http://localhost:4184/')
await page.waitForSelector('text=Alpha Wheat Fungicide 2026')
check('no chip before a trial is picked', (await page.locator('text=WORKING ON').count()) === 0)

// Results defaults to the trial with scores, then the pick is shared
await page.click('div:text-is("Results")')
await page.waitForSelector('select')
check('results opens on the scored trial', (await page.locator('select').first().inputValue()) === A)
await page.locator('select').first().selectOption(B)
await page.waitForTimeout(300)
check('sidebar chip shows the picked trial', (await page.locator('text=Bravo Canola Pre-em 2026').count()) >= 2)

await page.click('div:text-is("Harvest")')
await page.waitForSelector('select')
await page.waitForTimeout(400)
check('harvest opens on the same trial', (await page.locator('select').first().inputValue()) === B)

await page.click('div:text-is("Plans & signs")')
await page.waitForSelector('select')
await page.waitForTimeout(400)
check('plans & signs opens on the same trial', (await page.locator('select').first().inputValue()) === B)

// clearing the chip lets screens choose again
await page.locator('span[title="Let the screens choose their own trial again"]').click()
await page.click('div:text-is("Results")')
await page.waitForSelector('select')
await page.waitForTimeout(300)
check('after clearing, results goes back to its own default', (await page.locator('select').first().inputValue()) === A)

// the dashboard row picks it too, and the modal links across
await page.click('div:text-is("Trials")')
await page.waitForSelector('text=Bravo Canola Pre-em 2026')
check('seasons come from the data', (await page.locator('option[value="W2026"]').count()) >= 1 && (await page.locator('option[value="W2025"]').count()) === 0)
await page.locator('text=Bravo Canola Pre-em 2026').first().click()
await page.waitForSelector('text=Edit trial')
await page.click('span:text-is("Harvest ›")')
await page.waitForSelector('select')
await page.waitForTimeout(400)
check('dashboard row → Harvest link lands on that trial', (await page.locator('select').first().inputValue()) === B)
check('no page errors', errors.length === 0)
if (errors.length) console.error(errors.join('\n'))
await browser.close(); server.close()
console.log(`${passed} trial-context checks passed`)
