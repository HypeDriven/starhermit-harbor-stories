// The packaged game in headless Chrome (playwright-core) at a desktop and a
// phone viewport: the loader starts the pinned engine, the title shows, the
// accessibility controls play both story branches and inspect the repair board,
// with no console errors or warnings and no error screen. Run after
// `npm run package` (the web runtime refuses files the index does not list).
//   node tests/browser.mjs [--shots DIR]
// The same server and environment filter as ~/games/tools/engine-web-smoke.mjs.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const shots = args.includes('--shots') ? resolve(args[args.indexOf('--shots') + 1]) : null;

function findPlaywright() {
  for (const r of [dir, '/', resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.opus': 'audio/ogg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-features=Vulkan', ...JSON.parse(process.env.CHROME_EXTRA_ARGS || '[]')],
});
let failed = false;
const views = [
  { name: 'desktop', viewport: { width: 1366, height: 768 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
];
try {
  for (const v of views) {
    const ctx = await browser.newContext({ viewport: v.viewport, isMobile: v.isMobile, hasTouch: v.hasTouch, deviceScaleFactor: v.deviceScaleFactor, locale: 'en-US' });
    const page = await ctx.newPage();
    const problems = [];
    const environment = /^No available adapters\.$|GL Driver Message/;
    page.on('console', (m) => {
      if ((m.type() === 'error' || m.type() === 'warning') && !environment.test(m.text())) problems.push(`${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
    await page.goto(url, { waitUntil: 'load' });
    const started = await page.waitForFunction(() => {
      const s = document.getElementById('starhermit-status');
      return document.documentElement.dataset.starhermit === 'error' || (s && s.hidden);
    }, null, { timeout: 60000 }).then(() => true, () => false);
    await page.waitForTimeout(5000);
    const shot = async (name) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, `${v.name}-${name}.png`) }); } };
    await shot('title');
    let routeError = '';
    if (started && await page.evaluate(() => document.documentElement.dataset.starhermit !== 'error')) {
      const access = page.locator('#starhermit-access');
      const button = (name) => access.getByRole('button', { name, exact: typeof name === 'string' });
      const activate = async (name) => button(name).evaluate((node) => node.click(), { timeout: 10000 });
      const cellName = (r, c, item = '') => new RegExp(`^Row ${r}, column ${c}: ${item}`);
      const cell = (r, c) => activate(cellName(r, c));
      const awaitButton = (name) => button(name).waitFor({ state: 'attached', timeout: 10000 });
      const waitFor = (text) => access.getByText(text, { exact: false }).first().waitFor({ state: 'attached', timeout: 10000 });
      const action = async (from, to, item, result) => {
        await cell(...from);
        await access.getByRole('button', { name: cellName(...from), pressed: true }).waitFor({ state: 'attached', timeout: 10000 });
        if (to) {
          await cell(...to);
          await awaitButton(cellName(...to, item));
        } else await activate('Deliver selected');
        if (result) await waitFor(result);
      };
      try {
        await activate('Play');
        await waitFor('Restoration tasks');
        await action([1, 2], [1, 3], 'Pier Lantern');
        await activate('Undo');
        await awaitButton(cellName(1, 2, 'Candle Lamp'));
        await action([1, 2], [1, 3], 'Pier Lantern');
        await action([1, 3], null, null, 'Hang the pier lamp complete!');
        await action([1, 5], [2, 5], 'Pier Lantern');
        await action([2, 2], [3, 1], 'Mallet');
        await action([3, 1], [4, 1], 'Claw Hammer');
        await action([3, 5], [4, 2], 'Twine');
        await action([4, 2], [5, 1], 'Rope Coil');
        await action([5, 1], null, null, 'A Lamp for the Fog');
        await activate(v.hasTouch ? 'Light the ferry steps' : 'Light the skiff landing');
        await waitFor(v.hasTouch ? 'The ferry crew hangs the lamp' : 'Wren carries the lamp');
        await activate('Next repair');
        await waitFor('Planks and Pegs');
        await waitFor(v.hasTouch ? 'Light the far ferry steps' : 'Mark Wren’s safe berth');
        await waitFor(v.hasTouch ? 'Pier Lantern 0/1' : 'Rope Coil 0/1');
        await access.getByRole('img', { name: v.hasTouch ? 'Old Tob' : 'Wren', exact: true }).waitFor({ state: 'attached', timeout: 10000 });
        await shot('choice-consequence');
        await activate('Quit to title');
        await activate('Pier shed');
        for (const [fitting, fitted] of [['Hang a lamp', 'Lamp hung'], ['Paint the shed', 'Shed painted'], ['Hang a rope coil', 'Rope coil hung']]) {
          await activate(fitting);
          await awaitButton(fitted);
        }
        await activate('Back');
        await activate('Repair board');
        await awaitButton(/^Today’s tide · \d{4}-\d{2}-\d{2}$/);
        for (const label of ['Endless Tide', 'Casual', 'Apprentice', 'Expert', 'Tide Clock', 'Rope Burn', 'Cramped Jetty', 'Master’s Order', 'Storm Surge', 'The Gauntlet']) {
          await awaitButton(label);
        }
        await activate('Casual');
        await waitFor('Odd jobs');
        await awaitButton('Undo');
        await activate('Quit to title');
        await page.reload({ waitUntil: 'load' });
        await activate('Continue repairs');
        await waitFor(v.hasTouch ? 'Light the far ferry steps' : 'Mark Wren’s safe berth');
      } catch (e) { routeError = e.message; }
    }
    const state = await page.evaluate(() => document.documentElement.dataset.starhermit ?? '');
    const errorText = state === 'error' ? await page.evaluate(() => document.querySelector('[role=alert]')?.textContent ?? '') : '';
    const ok = started && state !== 'error' && problems.length === 0 && !routeError;
    failed ||= !ok;
    console.log(`${ok ? 'ok' : 'not ok'} - ${v.name}: started=${started} state=${state || '-'}${errorText ? ` error="${errorText.trim()}"` : ''}`);
    for (const p of problems) console.log(`  ${p}`);
    if (routeError) console.log(`  ${routeError}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
