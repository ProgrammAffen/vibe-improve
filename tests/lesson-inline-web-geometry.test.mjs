import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const {outputFiles} = await build({
  entryPoints: ['apps/local-ui/src/lesson/inline-web-geometry.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const {readInlineGeometry} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const box = (left, top, width, height) => ({left, top, width, height, right: left + width, bottom: top + height});
const element = (bounds, options = {}) => ({
  getBoundingClientRect: () => bounds,
  style: {overflowX: 'visible', overflowY: 'visible', visibility: 'visible', display: 'block', ...options.style},
  matches: () => options.menu ?? false,
});
const slot = {
  getBoundingClientRect: () => box(100, 40, 400, 480),
  closest: () => null,
  parentElement: {
    getBoundingClientRect: () => box(0, 160, 600, 300),
    clientLeft: 0, clientTop: 0, clientWidth: 600, clientHeight: 280,
    style: {overflowX: 'auto', overflowY: 'auto'}, parentElement: null,
  },
};
const baseline = {
  frame: {x: 100, y: 40, width: 400, height: 480},
  clip: {x: 100, y: 160, width: 400, height: 280},
  viewport: {width: 1200, height: 800},
};

function withDOM({popups = [], modal = false, hidden = false} = {}, operation) {
  const originals = [globalThis.window, globalThis.document, globalThis.getComputedStyle];
  globalThis.window = {innerWidth: 1200, innerHeight: 800};
  globalThis.document = {hidden, querySelector: selector => selector === 'dialog[open]' && modal ? {} : null, querySelectorAll: () => popups};
  globalThis.getComputedStyle = target => target.style;
  try { return operation(); }
  finally { [globalThis.window, globalThis.document, globalThis.getComputedStyle] = originals; }
}

test('insert menu preserves the live web viewport and excludes only the covered rectangle', () => {
  const dropdown = element(box(10, 90, 190, 250), {menu: true});
  const geometry = withDOM({popups: [dropdown]}, () => readInlineGeometry(slot));
  assert.deepEqual(geometry, {
    ...baseline, occlusions: [{x: 100, y: 160, width: 100, height: 180}], interactive: false,
  });
  assert.deepEqual(withDOM({}, () => readInlineGeometry(slot)), baseline, 'Closing the menu restores the complete visible webpage');
});

test('menus outside the web card preserve its image while routing click-away to the notebook', () => {
  const dropdown = element(box(600, 100, 200, 260), {menu: true});
  assert.deepEqual(withDOM({popups: [dropdown]}, () => readInlineGeometry(slot)), {...baseline, interactive: false});
  dropdown.style.visibility = 'hidden';
  assert.deepEqual(withDOM({popups: [dropdown]}, () => readInlineGeometry(slot)), baseline, 'An unpositioned or hidden menu must not cut the page');
});

test('toast overlays exclude only their native hit area, without disabling reading', () => {
  const toast = element(box(350, 400, 200, 80));
  assert.deepEqual(withDOM({popups: [toast]}, () => readInlineGeometry(slot)), {
    ...baseline, occlusions: [{x: 350, y: 400, width: 150, height: 40}],
  });
});

test('modal backdrops, offscreen cards and paused/resizing cards still hide native views', () => {
  const hidden = {...baseline, clip: {x: 0, y: 0, width: 0, height: 0}};
  assert.deepEqual(withDOM({modal: true}, () => readInlineGeometry(slot)), hidden);
  assert.deepEqual(withDOM({hidden: true}, () => readInlineGeometry(slot)), hidden);
  const paused = {...slot, closest: () => ({})};
  assert.deepEqual(withDOM({}, () => readInlineGeometry(paused)), hidden);
  const scrolled = {...slot, parentElement: {...slot.parentElement, getBoundingClientRect: () => box(0, 0, 600, 30), clientHeight: 30}};
  assert.deepEqual(withDOM({}, () => readInlineGeometry(scrolled)), hidden);
});

test('many overlays are bounded for the native bridge without exposing the truncated overlays', () => {
  const popups = Array.from({length: 19}, (_, i) => element(box(100 + i * 2, 160 + i * 2, 5, 5), {menu: true}));
  assert.deepEqual(withDOM({popups}, () => readInlineGeometry(slot)), {
    ...baseline, occlusions: [{x: 100, y: 160, width: 41, height: 41}], interactive: false,
  });
});
