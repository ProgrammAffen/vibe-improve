import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {regions} from '../packages/map-layout/map-themes.mjs';

const workbenchCSS = () => readFile('apps/local-ui/src/components/lesson-desk.css', 'utf8');
const themeBlocks = css => [...css.matchAll(/\.notebook-page\[data-lesson-theme="([^"]+)"\]\s*\{([^}]+)\}/g)];
const colors = body => Object.fromEntries([...body.matchAll(/--nb-([a-z-]+):\s*(#[0-9a-f]{6})\b/gi)].map(([,key,value])=>[key,value]));
const requiredRoles = ['shell','shell-deep','shell-light','paper','chat-paper','green','green-dark','gold','ink','muted','light-ink','assistant','assistant-raised','assistant-bubble','assistant-ink','assistant-muted','assistant-line','rim','rim-dark','rim-light'];

test('all route map scenes share one textured learning-desk structure and override only palette variables', async () => {
  const css = await workbenchCSS();
  const matches = themeBlocks(css);
  assert.deepEqual(new Set(['grassland', ...matches.map(match => match[1])]), new Set(Object.keys(regions)));
  const base = colors(css.match(/\.notebook-page\s*\{([^}]+)\}/)[1]);
  for (const role of requiredRoles) assert.ok(base[role], 'Grassland: '+role);
  for (const [,theme,declarations] of matches) {
    const palette = colors(declarations);
    for (const role of requiredRoles) assert.ok(palette[role], theme+': '+role);
    for (const declaration of declarations.split(';').map(value => value.trim()).filter(Boolean))
      assert.match(declaration, /^--nb-[\w-]+:/, 'Scene overrides must not change layout or controls');
  }
  const shells = [base.shell,...matches.map(([,theme,declarations])=>colors(declarations).shell)];
  assert.equal(new Set(shells).size,Object.keys(regions).length,'Distinct terrain palettes');
  const map = await readFile('apps/local-ui/src/components/AdventureMap.tsx','utf8');
  assert.match(map,/onStartLesson\(nodeId, terrain\)/);
  const app = await readFile('apps/local-ui/src/App.tsx','utf8');
  assert.match(app,/setLessonTheme\(theme\)/);
  assert.match(app,/theme=\{lessonTheme\}/);
});

test('every terrain has a restrained low-poly shell, smooth dark assistant and rounded paper and control edges', async () => {
  const css = await workbenchCSS();
  const texture = await readFile('apps/local-ui/src/components/lesson-facets.css','utf8');
  const notebook = await readFile('apps/local-ui/src/components/NotebookLesson.tsx','utf8');
  assert.ok(css.includes('./lesson-facets.css') || notebook.includes('./lesson-facets.css'),'The texture must actually load');
  for (const role of ['facets','band-facets','paper-grain','facet-bevel'])
    assert.match(texture,new RegExp('--nb-'+role+'\\s*:'),'Shared texture role '+role);
  assert.match(texture,/--nb-facets:\s*url\("data:image\/svg\+xml,/);
  assert.match(texture,/--nb-paper-grain:\s*url\("data:image\/svg\+xml,/);
  assert.ok(!/url\(["']?https?:/i.test(texture),'No external image dependency');
  assert.match(css,/\.notebook-header\s*\{[^}]*background:\s*var\(--nb-facets\)/);
  assert.match(css,/\.notebook-toolbar\s*\{[^}]*background:\s*var\(--nb-facets\)/);
  assert.match(css,/\.notebook-paper\s*\{[^}]*background:\s*[\s\S]*?var\(--nb-paper-grain\)[^}]*var\(--nb-paper\)[^}]*var\(--nb-rim-gradient\)/);
  const final=css.split('/* Final control/material refinement.')[1];
  assert.ok(final,'Check the final material overrides rather than historical CSS');
  assert.match(final,/\.notebook-chat\s*\{[^}]*background:\s*[^}]*var\(--nb-assistant\)/);
  for (const selector of ['notebook-chat','notebook-chat-heading','notebook-chat-message','notebook-chat-message.is-user']) {
    const rule=final.split('.'+selector+' {')[1]?.split('}')[0];
    assert.ok(rule,selector+' has a final surface rule');
    assert.doesNotMatch(rule,/var\(--nb-[\w-]*facets?\)/,selector+' uses a smooth surface');
  }
  assert.match(final,/\.notebook-page \.notebook-chat-tabs button\[aria-selected=true\]\s*\{[^}]*background:transparent/);
  assert.doesNotMatch(texture+css,/--nb-(?:control-bevel|(?:plate-|panel-)?cut)\b/);
  assert.match(final,/\.notebook-home,[^{}]*\.notebook-send,[^{}]*\)\s*\{[^}]*border-radius:var\(--nb-control-radius\)/);
  assert.match(final,/\.notebook-home,[^{}]*\.notebook-send,[^{}]*\)::before\s*\{[^}]*border-radius:inherit/);
  assert.match(css,/\.notebook-paper,\s*\.notebook-chat\s*\{[^}]*border-radius:var\(--nb-panel-radius\)/);
  assert.match(css,/\.notebook-paper::before,\.notebook-chat::before\s*\{[^}]*border-radius:calc\(var\(--nb-panel-radius\) - var\(--nb-frame-width\)\)/);
  for (const selector of ['notebook-cell','notebook-chat-message','notebook-composer'])
    assert.match(css,new RegExp('\\.'+selector+'\\s*\\{[^}]*border-radius:var\\(--nb-card-radius\\)'));
  assert.match(css,/\.notebook-composer\s*\{[^}]*background:\s*var\(--nb-paper-grain\)[^}]*var\(--nb-chat-paper\)/);
  assert.match(css,/\.notebook-chat-message\.is-user\s*\{[^}]*background:[^}]*var\(--nb-assistant-bubble\)/);
  assert.match(css,/\.notebook-page\s+\.notebook-chat-message\s+\.lesson-rich-editor[^}]+\{[^}]*color:\s*var\(--nb-assistant-ink\)/);
});

// Text colors are checked against the actual semantic surfaces used in the
// redesigned workbench, including both filled chat bubble and plain assistant.
test('the nine workbench palettes maintain readable prose, dark sidebar text and primary action contrast',async()=>{
  const css=await workbenchCSS();
  const base=colors(css.match(/\.notebook-page\s*\{([^}]+)\}/)[1]);
  const palette=[['grassland',base],...themeBlocks(css).map(([,theme,declarations])=>[theme,{...base,...colors(declarations)}])];
  const luminance=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);
  const contrast=(a,b)=>{const l=[luminance(a),luminance(b)].sort((x,y)=>y-x);return(l[0]+.05)/(l[1]+.05);};
  const pairs=[['ink','paper'],['ink','chat-paper'],['muted','chat-paper'],['muted','paper'],['green-dark','soft'],['green-dark','tint'],['shell-deep','gold'],['shell-deep','rim'],['shell-deep','rim-light'],['light-ink','shell'],['light-ink','shell-light'],['assistant-ink','assistant'],['assistant-ink','assistant-raised'],['assistant-ink','assistant-bubble'],['assistant-muted','assistant'],['assistant-muted','assistant-raised']];
  for(const [theme,c] of palette)for(const [fg,bg] of pairs)
    assert.ok(contrast(c[fg],c[bg])>=4.5,theme+': '+fg+'/'+bg+' '+contrast(c[fg],c[bg]).toFixed(2));
});
