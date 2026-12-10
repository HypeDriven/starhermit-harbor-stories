// First-time phone player (390×844). Plays stage 1 by the on-screen Hint,
// opens Settings on the repair-complete card, then looks at stage 2.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = resolve(dir, 'out/playtest/phone'); mkdirSync(out, { recursive: true });
function findPW() { for (const r of [dir, '/', resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) { const p = join(r, 'node_modules', 'playwright-core'); if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core'); } throw new Error('no pw'); }
const { chromium } = findPW();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.opus': 'audio/ogg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-features=Vulkan', ...JSON.parse(process.env.CHROME_EXTRA_ARGS || '[]')] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'en-US' });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
let n = 0;
const shot = async (label) => { await page.screenshot({ path: join(out, String(n++).padStart(2, '0') + '.png') }); console.log('shot', n - 1, label); };
const texts = () => page.evaluate(() => (document.getElementById('starhermit-access')?.innerText || '').replace(/\n+/g, ' | ').slice(0, 1800));
const hintText = () => page.evaluate(() => {
  const last = document.getElementById('starhermit-live-polite')?.lastElementChild?.textContent?.trim() || '';
  return last.startsWith('Hint:') ? last.replace(/^Hint:\s*/, '') : '';
});
const wait = (ms) => page.waitForTimeout(ms);
// element.click() is the access path (no pointerType). A finger tap is the
// canvas's, and a missed one leaves the live region on the previous line.
const press = async (re) => {
  const label = await page.evaluate((source) => {
    const rx = new RegExp(source);
    const btn = [...document.querySelectorAll('#starhermit-access [role=button]')].find((e) => rx.test((e.getAttribute('aria-label') || e.textContent || '').trim()));
    if (!btn) return '';
    btn.click();
    return (btn.getAttribute('aria-label') || btn.textContent).trim().slice(0, 90);
  }, re.source);
  if (!label) { console.log('MISSING', String(re)); return null; }
  console.log('tap', label); await wait(400); return label;
};
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => { const s = document.getElementById('starhermit-status'); return document.documentElement.dataset.starhermit === 'error' || (s && s.hidden); }, null, { timeout: 90000 }).catch(() => {});
await page.locator('#starhermit-access').getByRole('button', { name: 'Play', exact: true }).waitFor({ state: 'attached', timeout: 90000 }).catch((e) => console.log('no play', e.message));
await wait(2500);
await shot('title');
await page.mouse.wheel(0, -800); await wait(400);
await press(/^Play$/); await wait(2000); await shot('stage1');
console.log('stage1', await texts());
for (let i = 0; i < 16; i++) {
  const before = await texts();
  if (/Repair complete|Light the skiff landing/.test(before)) break;
  await press(/^Hint$/);
  let h = '';
  for (let w = 0; w < 15 && !h; w++) { await wait(150); h = await hintText(); }
  console.log('hint', h.slice(0, 160));
  const nums = [...h.matchAll(/row (\d+), column (\d+)/g)].map((x) => [x[1], x[2]]);
  if (/^deliver /i.test(h.trim())) {
    const item = h.replace(/^.*deliver /i, '').trim().replace(/[.\s]+$/, '');
    const cell = await press(new RegExp('^Row \\d+, column \\d+: ' + item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
    if (!cell) continue;
    await press(/^Deliver selected$/);
  } else if (nums.length >= 2) {
    await press(new RegExp(`^Row ${nums[0][0]}, column ${nums[0][1]}:`));
    await press(new RegExp(`^Row ${nums[1][0]}, column ${nums[1][1]}:`));
  } else if (nums.length === 1) {
    await press(new RegExp(`^Row ${nums[0][0]}, column ${nums[0][1]}:`));
    await press(/^Deliver selected$/);
  } else break;
  await wait(600);
  if (i === 1 || i === 3) await shot('play' + i);
  if (/Combo x[2-9]|streak/.test(await texts()) && i < 6) await shot('combo');
}
await shot('result');
console.log('result', await texts());
await page.mouse.wheel(0, -800); await wait(200);
await press(/^Settings$/); await wait(1200); await shot('settings-modal');
console.log('settings', await texts());
await press(/^Close$/); await wait(600);
await press(/^Light the skiff landing$/); await wait(800); await shot('choice');
await press(/^Next repair$/); await wait(1800);
await page.mouse.wheel(0, -800); await wait(200); await shot('stage2');
console.log('stage2', await texts());
await browser.close(); server.close();
