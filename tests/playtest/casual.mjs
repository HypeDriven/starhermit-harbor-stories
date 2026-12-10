// Casual player, about two minutes: title, a few hinted moves on stage 1, stop
// when the story card opens. 1440×900.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = resolve(dir, 'out/playtest/casual'); mkdirSync(out, { recursive: true });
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
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
let n = 0;
const shot = async (label) => { await page.screenshot({ path: join(out, String(n++).padStart(2, '0') + '.png') }); console.log('shot', n - 1, label); };
const acc = page.locator('#starhermit-access');
const blob = async () => (await acc.innerText()).replace(/\n+/g, ' | ').slice(0, 1800);
const hintText = () => page.evaluate(() => {
  const last = document.getElementById('starhermit-live-polite')?.lastElementChild?.textContent?.trim() || '';
  return last.startsWith('Hint:') ? last.replace(/^Hint:\s*/, '') : '';
});
const clickRe = async (re) => {
  const b = acc.getByRole('button', { name: re }).first();
  const box = await b.boundingBox().catch(() => null);
  if (!box || box.width < 2) { console.log('no box', String(re)); return false; }
  await page.mouse.click(box.x + box.width / 2, box.y + Math.min(box.height / 2, 20));
  await page.waitForTimeout(500);
  return true;
};
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => { const s = document.getElementById('starhermit-status'); return document.documentElement.dataset.starhermit === 'error' || (s && s.hidden); }, null, { timeout: 90000 });
for (let i = 0; i < 40; i++) { if ((await blob()).includes('Play')) break; await page.waitForTimeout(1000); }
await shot('title');
await clickRe(/^Play$/); await page.waitForTimeout(1200); await shot('start');
console.log('start', await blob());
for (let i = 0; i < 8; i++) {
  if (/Repair complete|Light the skiff/.test(await blob())) break;
  await clickRe(/^Hint$/);
  let h = '';
  for (let w = 0; w < 15 && !h; w++) { await page.waitForTimeout(150); h = await hintText(); }
  console.log('hint', h.slice(0, 140));
  const nums = [...h.matchAll(/row (\d+), column (\d+)/g)];
  if (/^deliver /i.test(h.trim())) {
    const item = h.replace(/^.*deliver /i, '').trim().replace(/[.\s]+$/, '');
    await clickRe(new RegExp('^Row \\d+, column \\d+: ' + item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
    await clickRe(/^Deliver selected$/);
  } else if (nums.length >= 2) {
    await clickRe(new RegExp(`^Row ${nums[0][1]}, column ${nums[0][2]}:`));
    await clickRe(new RegExp(`^Row ${nums[1][1]}, column ${nums[1][2]}:`));
  } else break;
  await shot('move' + i);
}
await shot('end');
console.log('end', await blob());
await browser.close(); server.close();
