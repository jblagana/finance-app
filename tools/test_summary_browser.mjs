// npm install playwright outside the repository or supply PLAYWRIGHT_MODULE.
// Run with: node tools/test_summary_browser.mjs (Chromium only; uses synthetic data).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const server = createServer((req,res) => {
  const u = new URL(req.url,'http://localhost');
  const file = u.pathname === '/' ? '/index.html' : u.pathname;
  if (!/^[/][A-Za-z0-9./-]+$/.test(file) || file.includes('..')) return res.writeHead(404).end();
  try {
    const body = readFileSync(path.join(root,file));
    const types = {'.html':'text/html','.js':'application/javascript','.webmanifest':'application/manifest+json','.woff2':'font/woff2'};
    res.writeHead(200,{'Content-Type':types[path.extname(file)] || 'application/octet-stream'}).end(body);
  } catch (_) { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const endpoint = 'https://mock-sheets.example/summary', opt = {viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,serviceWorkers:'block'};
let browser;
try {
  browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH || undefined, args:['--no-sandbox'] });
  const context = await browser.newContext(opt);
  const page = await context.newPage();
  const posts = [];
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  let succeed = true;
  await page.route(endpoint, async route => {
    const request = route.request();
    const headers = {'access-control-allow-origin':base, 'access-control-allow-headers':'content-type', 'access-control-allow-methods':'POST, OPTIONS'};
    if (request.method() === 'OPTIONS') return route.fulfill({status:204,headers});
    posts.push(request.postDataJSON());
    return route.fulfill({status:succeed?200:502,headers,json:succeed?{syncedAt:new Date().toISOString()}:{error:'fixture error'}});
  });
  await page.goto(base);
  await page.waitForFunction(() => window.FinApp?.state?.adjLoaded === true);
  await page.evaluate(() => FinApp.addTxn({date:FinApp.todayISO(),kind:'cash_out',category:'Food',amount:125.50,note:'private browser fixture',account:'Cash'}));
  await page.locator('#setBtn').click();
  await page.getByRole('button', {name:/Share spending summary/}).click();
  const toggle = page.getByRole('checkbox',{name:'Share from this device'});
  const status = page.locator('#summaryStatus');
  assert.equal(await toggle.isChecked(),false);
  assert.equal(posts.length,0);
  await toggle.click();  // invalid settings intentionally leave it off
  assert.equal(await toggle.isChecked(),false);
  await page.getByLabel('Summary relay URL').fill(endpoint);
  await page.getByLabel('Dedicated write token').fill('a'.repeat(64));
  await toggle.check();
  await page.waitForFunction(() => document.querySelector('#summaryStatus').textContent.startsWith('Last synced:'));
  assert.equal(posts.length,1);
  assert.deepEqual(Object.keys(posts[0]).sort(), ['token','version','weeks']);
  assert.equal(posts[0].weeks.at(-1)[1],12550);
  assert.doesNotMatch(JSON.stringify(posts[0]),/private browser fixture|Cash/);
  assert.equal(await page.getByLabel('Dedicated write token').inputValue(),'');
  assert.equal(await page.locator('#setSheet').evaluate(e=>e.scrollWidth <= e.clientWidth + 1),true);
  if (process.env.SUMMARY_SCREENSHOT) await page.screenshot({path:process.env.SUMMARY_SCREENSHOT});
  succeed = false;
  await page.getByRole('button',{name:'Sync now'}).click();
  await page.waitForFunction(() => document.querySelector('#summaryStatus').textContent.includes('No update confirmed'));
  assert.equal(posts.length,2);
  await toggle.uncheck();
  assert.match(await status.textContent(),/Off/);
  assert.ok(!(await page.evaluate(() => localStorage.getItem('fin.summary-sync.v1'))).includes('a'.repeat(64)));
  await page.reload();
  await page.waitForFunction(() => window.FinApp?.state?.adjLoaded === true);
  await page.waitForTimeout(1600);
  assert.equal(posts.length,2);
  assert.deepEqual(errors,[]);
  console.log('PASS mobile Settings: default-off, auto upload, minimized data, confirmed status, relay failure and opt-out across reload');
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
