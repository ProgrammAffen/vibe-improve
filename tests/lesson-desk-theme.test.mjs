import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {regions} from '../packages/map-layout/map-themes.mjs';

test('all route map scenes share one learning-desk structure and override only palette variables', async () => {
  const css = await readFile('apps/local-ui/src/components/lesson-desk.css', 'utf8');
  const matches = [...css.matchAll(/\.notebook-page\[data-lesson-theme="([^"]+)"\]\s*\{([^}]+)\}/g)];
  assert.deepEqual(new Set(['grassland', ...matches.map(match => match[1])]), new Set(Object.keys(regions)));
  for (const [,theme,declarations] of matches) {
    assert.ok(declarations.includes('--nb-shell:'), theme);
    assert.ok(declarations.includes('--nb-paper:'), theme);
    assert.ok(declarations.includes('--nb-green:'), theme);
    assert.ok(declarations.includes('--nb-gold:'), theme);
    for (const declaration of declarations.split(';').map(value => value.trim()).filter(Boolean))
      assert.match(declaration, /^--nb-[\w-]+:/, 'Scene overrides must not change layout or controls');
  }
  const map = await readFile('apps/local-ui/src/components/AdventureMap.tsx','utf8');
  assert.match(map,/onStartLesson\(nodeId, terrain\)/);
  const app = await readFile('apps/local-ui/src/App.tsx','utf8');
  assert.match(app,/setLessonTheme\(theme\)/);
  assert.match(app,/theme=\{lessonTheme\}/);
});

test('the nine workbench palettes maintain readable prose, sidebar text and primary action contrast',async()=>{
  const css=await readFile('apps/local-ui/src/components/lesson-desk.css','utf8');
  const colors=body=>Object.fromEntries([...body.matchAll(/--nb-([a-z-]+):\s*(#[0-9a-f]{6})\b/gi)].map(([,key,value])=>[key,value]));
  const base=colors(css.match(/\.notebook-page\s*\{([^}]+)\}/)[1]);
  const palette=[['grassland',base],...[...css.matchAll(/\.notebook-page\[data-lesson-theme="([^"]+)"\]\s*\{([^}]+)\}/g)].map(([,theme,declarations])=>[theme,{...base,...colors(declarations)}])];
  const luminance=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);
  const contrast=(a,b)=>{const l=[luminance(a),luminance(b)].sort((x,y)=>y-x);return(l[0]+.05)/(l[1]+.05);};
  for(const [theme,c] of palette)for(const [fg,bg] of [['ink','paper'],['ink','chat-paper'],['muted','chat-paper'],['muted','paper'],['green-dark','soft'],['green-dark','tint'],['shell-deep','gold'],['light-ink','shell'],['light-ink','shell-light']])
    assert.ok(contrast(c[fg],c[bg])>=4.5,theme+': '+fg+'/'+bg+' '+contrast(c[fg],c[bg]).toFixed(2));
});
