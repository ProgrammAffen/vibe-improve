import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {transform} from 'esbuild';

const dir = 'apps/local-ui/src/components/';
const style = () => readFile(dir + 'lesson-scrollbars.css', 'utf8');
const withoutComments = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const requiredSurfaces = [
  '.notebook-scroll', '.notebook-chat-scroll', '.notebook-note-desk',
  '.notebook-pdf-scroll', '.notebook-transcript-lines', '.notebook-gallery-thumbs',
  '.notebook-plain', '.notebook-thread-preview', '.notebook-citations',
  '.notebook-record-body blockquote', '.notebook-chat-source', '.notebook-chat-source > span',
  '.lesson-note-origin blockquote', '.lesson-note-sheet', '.lesson-notes', '.lesson-notes-results', '.notebook-note-desk blockquote', '.notebook-chat-error',
  '.notebook-agent-settings', '.notebook-proposal .lesson-rich-editor', '.lesson-rich-content pre',
  '.lesson-rich-math[data-type="block-math"]', '.lesson-rich-math-preview',
  '.lesson-quiz', '.stone-dialog .stone-dialog-inner', 'textarea',
  '.resource-dialog-content', '.resource-dialog .resource-list', '.resource-picker-list',
  '.game-select-options',
];
const ruleList = section => [...section.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
  .map(([,selector,body]) => ({selector: selector.trim(), body}));
function verifyScope(rule, property) {
  assert.ok(rule, property + ' is defined');
  assert.match(rule.selector, /\.notebook-page\s+:is\(/, property + ' stays scoped to the workbench');
  for (const surface of requiredSurfaces)
    assert.ok(rule.selector.includes(surface), property + ' covers ' + surface);
  assert.ok(rule.selector.includes('body:has(.notebook-page) > .game-select-options'), 'Portal menus use the same scrollbar treatment');
  assert.doesNotMatch(rule.selector, /iframe|webview|\.notebook-web-slot|\bvideo\b|\baudio\b/, 'Do not restyle embedded websites or native playback controls');
}

test('all owned panels have themed standard scrollbars and explicit WebKit resets at equal scope', async () => {
  const css = withoutComments(await style());
  const [standard, remainder] = css.split('@supports selector(::-webkit-scrollbar) {');
  assert.ok(remainder);
  const [webkit] = remainder.split('@media (forced-colors: active)');
  const standardRule = ruleList(standard).find(({body}) => /scrollbar-width:\s*thin;/.test(body));
  verifyScope(standardRule, 'Firefox scrollbar');
  assert.match(standardRule.body, /scrollbar-color:\s*var\(--nb-scroll-thumb\) var\(--nb-scroll-rail\);/);
  const webkitRules = ruleList(webkit);
  const reset = webkitRules.find(({body}) => /scrollbar-width:\s*auto;/.test(body));
  verifyScope(reset, 'WebKit reset');
  assert.match(reset.body, /scrollbar-color:\s*auto;/);
  assert.equal(reset.selector.replace(/\s+/g, " "), standardRule.selector.replace(/\s+/g, " "), 'A less-specific auto reset would leave standard styles overriding pseudo styles');
  const outer = webkitRules.find(({selector}) => selector.endsWith('::-webkit-scrollbar'));
  verifyScope(outer, 'WebKit scrollbar');
  assert.match(outer.body, /display:\s*block;/, 'Overrides global modal scrollbar hiding');
  assert.match(outer.body,/width:\s*var\(--nb-scroll-size\);/);
  assert.match(outer.body,/height:\s*var\(--nb-scroll-size\);/);
  assert.match(outer.body,/background:\s*var\(--nb-scroll-rail\);/);
  for (const pseudo of ['track','corner','thumb','thumb:hover','thumb:active'])
    verifyScope(webkitRules.find(({selector}) => selector.includes('::-webkit-scrollbar-' + pseudo)), pseudo);
  const thumb = webkitRules.find(({selector}) => selector.endsWith('::-webkit-scrollbar-thumb'));
  assert.match(thumb.body,/background:\s*var\(--nb-scroll-thumb\);/);
  assert.match(thumb.body,/border:\s*var\(--nb-scroll-inset\) solid var\(--nb-scroll-rail\);/);
  assert.doesNotMatch(css,/scrollbar-width:\s*none|::-webkit-scrollbar[^\{]*\{[^}]*display:\s*none/);
});

test('scrollbar palette is taken from the actual terrain, distinct paper and dark assistant roles', async () => {
  const css = await style();
  assert.match(css,/\.notebook-page\s*\{[^}]*--nb-scroll-rail:\s*var\(--nb-paper\);[^}]*--nb-scroll-thumb:\s*var\(--nb-green-dark\);/);
  assert.match(css,/\.notebook-page \.notebook-chat\s*\{[^}]*--nb-scroll-rail:\s*var\(--nb-assistant\);[^}]*--nb-scroll-thumb:\s*var\(--nb-assistant-muted\);/);
  const themeCSS = await readFile(dir + 'lesson-desk.css', 'utf8');
  const colors = body => Object.fromEntries([...body.matchAll(/--nb-([a-z-]+):\s*(#[0-9a-f]{6})\b/gi)].map(([,role,value])=>[role,value]));
  const base = colors(themeCSS.match(/\.notebook-page\s*\{([^}]+)\}/)[1]);
  const palettes = [['grassland',base], ...[...themeCSS.matchAll(/\.notebook-page\[data-lesson-theme="([^"]+)"\]\s*\{([^}]+)\}/g)]
    .map(([,theme,body])=>[theme,{...base,...colors(body)}])];
  assert.equal(palettes.length,9);
  const luminance = hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);
  const contrast = (a,b) => {const l=[luminance(a),luminance(b)].sort((x,y)=>y-x);return(l[0]+.05)/(l[1]+.05);};
  for (const [theme,palette] of palettes) {
    for (const thumb of ['green-dark','ink']) for (const rail of ['paper','ground','tint','chat-paper'])
      assert.ok(contrast(palette[thumb],palette[rail])>=3,theme + ' light surfaces: ' + thumb + ' / ' + rail);
    for (const thumb of ['assistant-muted','light-ink']) for (const rail of ['assistant','assistant-raised'])
      assert.ok(contrast(palette[thumb],palette[rail])>=3,theme + ' dark surfaces: ' + thumb + ' / ' + rail);
  }
});

test('forced colors restores system color and sizing and compiled CSS retains both paths', async () => {
  const css = withoutComments(await style());
  const rules = ruleList(css.split('@media (forced-colors: active) {')[1]);
  verifyScope(rules[0], 'Forced colors');
  assert.match(rules[0].body,/scrollbar-width:\s*auto;/);
  assert.match(rules[0].body,/scrollbar-color:\s*auto;/);
  assert.match(rules[0].body,/--nb-scroll-size:\s*auto\b/);
  assert.match(rules[0].body,/--nb-scroll-rail:\s*Canvas\b/);
  assert.match(rules[0].body,/--nb-scroll-thumb:\s*CanvasText\b/);
  assert.doesNotMatch(css,/forced-color-adjust:\s*none/);
  const compiled = await transform(css, {loader:'css',target:['safari17.4','chrome121','firefox121'],minify:true});
  assert.equal(compiled.warnings.length,0);
  assert.match(compiled.code,/scrollbar-color:/);
  assert.match(compiled.code,/::-webkit-scrollbar-thumb/);
  assert.match(compiled.code,/\(forced-colors:\s*active\)/);
});
