import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

await mkdir('tmp/checks/camp-settings', {recursive: true});
const directory = await mkdtemp('tmp/checks/camp-settings/ui-');
const outfile = resolve(directory, 'settings.mjs');
await build({
  entryPoints: ['apps/local-ui/src/components/SettingsPage.tsx'],
  platform: 'node', bundle: true, packages: 'external', format: 'esm',
  define: {'import.meta.env.BASE_URL': '"/vibe-improve/"'}, loader: {'.css': 'empty'}, outfile,
});
const {default: SettingsPage, SettingsSurface} = await import(pathToFileURL(outfile).href);
const noop = () => {};
const preferences = {motion: true, volume: 73, enabled: false, effects: true};
function render(language, activeId, options = {}) {
  return renderToStaticMarkup(createElement(SettingsPage, {
    language, activeId, sound: preferences, reducedMotion: false, busy: false,
    onSelect: noop, onBack: noop, onSound: noop, onLanguage: noop, onAccount: noop, onAgents: noop,
    ...options,
  }));
}

test('each settings category stays in the same navigation column with its own controls', () => {
  const groups = {general: ['language', 'motion'], sound: ['enabled', 'volume', 'effects'], agents: ['manage'], account: ['identity', 'open']};
  for (const language of ['zh-CN', 'en']) {
    for (const [category, keys] of Object.entries(groups)) {
      const html = render(language, category);
      const nav = html.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1];
      assert.equal(nav.match(/<button\b/g).length, 4);
      assert.equal(nav.match(/aria-current="page"/g).length, 1);
      assert.deepEqual([...html.matchAll(/data-setting-id="([^"]+)"/g)].map(m => m[1]), keys);
      const title = html.match(/<h2[^>]*><span>([^<]+)<\/span><\/h2>/)[1];
      const active = nav.match(/<button[^>]*aria-current="page"[^>]*>([\s\S]*?)<\/button>/)[1];
      assert.ok(active.includes('>' + title + '</span>'));
    }
  }
});

test('motion respects the system preference and sound retains the configured levels', () => {
  assert.match(render('en', 'general'), /role="switch"[^>]*aria-checked="true"/);
  for (const language of ['en', 'zh-CN']) {
    const html = render(language, 'general', {reducedMotion: true});
    assert.match(html, /role="combobox"/);
    assert.match(html, /role="switch"[^>]*aria-checked="false"[^>]*disabled/);
    assert.match(html, language === 'en' ? /Reduce Motion/ : /减弱动态效果/);
    const sound = render(language, 'sound');
    assert.match(sound, /type="range"[^>]*aria-valuetext="73%"[^>]*value="73"/);
    assert.deepEqual([...sound.matchAll(/aria-checked="([^"]+)"/g)].map(m => m[1]), ['false', 'true']);
  }
});

test('account and agent actions retain unavailable states', () => {
  assert.match(render('en', 'account'), /Not signed in/);
  const account = render('zh-CN', 'account', {accountName: '远行者', busy: true});
  assert.match(account, /远行者/);
  assert.match(account, /<button[^>]*disabled[^>]*data-setting-id="open"/);
  assert.match(render('en', 'agents', {onAgents: undefined}), /data-setting-id="manage"[\s\S]*<button[^>]*disabled/);
});

test('extended categories and long labels keep all controls reachable by their stable ids', () => {
  const label = {zh: '界面语言', en: 'Preferred application language'};
  const options = Array.from({length: 12}, (_, i) => ({value: String(i), label: 'Language ' + i}));
  const items = Array.from({length: 20}, (_, i) => ({id: 'item-' + i, label, icon: 'language', kind: 'select', value: '11', options, onChange: noop}));
  const categories = Array.from({length: 8}, (_, i) => ({id: String(i), icon: 'general', label, groups: [{id: 'extended', items}]}));
  const html = renderToStaticMarkup(createElement(SettingsSurface, {categories, language: 'en', activeId: '7', onSelect: noop, onBack: noop}));
  assert.equal(html.match(/aria-controls="[^"]+-content"/g).length, 8);
  assert.equal(html.match(/role="combobox"/g).length, 20);
  assert.equal(html.match(/>Language 11</g).length, 20);
  const labels = [...html.matchAll(/<label id="([^"]+)" for="([^"]+)"/g)];
  assert.equal(new Set(labels.map(m => m[2])).size, 20);
  for (const [, labelId, id] of labels) {
    assert.ok(html.includes('id="' + id + '"'));
    assert.ok(html.includes('aria-labelledby="' + labelId + '"'));
  }
});
