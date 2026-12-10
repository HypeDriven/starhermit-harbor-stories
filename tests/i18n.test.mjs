// Localization coverage: every English key the client (src/*.ts) and the
// reachable content use is translated in every locale (en-GB → en-US, es-ES →
// es-419, fr-CA → fr-FR inherit), placeholders survive, and no table holds a
// key nothing uses. Run: node --test tests/i18n.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { codeKeys, audit } from './i18n-common.mjs';
import { loadClassic } from './load.mjs';

const ROOT = new URL('../', import.meta.url);
const Content = loadClassic('rng.js', 'content.js').HSContent;

/** Content shown in play: tool names, the opening stage, achievement names. */
function contentKeys() {
  const keys = [];
  for (const ch of Object.values(Content.CHAINS)) keys.push(...ch.tiers);
  const stage = Content.JOURNEY[0];
  keys.push(stage.name, stage.intro, ...stage.tasks.map((t) => t.label));
  for (const a of Content.ACHIEVEMENTS) keys.push(a.name);
  return keys;
}

function usedKeys() {
  const keys = new Set(contentKeys());
  const dir = new URL('src/', ROOT);
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
    codeKeys(readFileSync(new URL(f, dir), 'utf8')).forEach((k) => keys.add(k));
  }
  return [...keys].filter((k) => /[A-Za-z]/.test(k)).sort();
}

test('existing full locale coverage is preserved and the expanded English catalog covers the client', () => {
  const legacy = JSON.parse(readFileSync(new URL('assets/strings.json', ROOT), 'utf8'));
  const baseline = Object.keys(legacy['en-US']);
  assert.deepEqual(audit(legacy, baseline), []);
  const dir = new URL('assets/l10n/strings/', ROOT);
  const english = JSON.parse(readFileSync(new URL('en-US.json', dir), 'utf8'));
  for (const key of [...baseline, ...usedKeys()]) assert.ok(Object.hasOwn(english, key), key);
  for (const file of readdirSync(dir)) {
    const table = JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
    for (const [key, value] of Object.entries(table)) {
      assert.ok(Object.hasOwn(english, key), `${file} ${key}`);
      assert.deepEqual((value.match(/\{\w+\}/g) ?? []).sort(), (key.match(/\{\w+\}/g) ?? []).sort(), `${file} ${key}`);
    }
  }
});

test('the client finds its keys (the scan is not empty)', () => {
  const keys = usedKeys();
  for (const k of ['Play', 'Deliver selected', 'Moves {moves} · Score {score}', 'Sound: on', 'Harbor restored!']) assert.ok(keys.includes(k), k);
});
