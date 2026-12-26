import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir, mkdtemp} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

await mkdir('tmp/checks/lesson-notes', {recursive:true});
const directory = await mkdtemp(resolve('tmp/checks/lesson-notes/panel-'));
const outfile = resolve(directory, 'panel.mjs');
await build({
  stdin: {contents: `
    export {default as LessonNotes} from './apps/local-ui/src/lesson/LessonNotes.tsx';
    export * from './apps/local-ui/src/lesson/note-display.ts';
  `, resolveDir:process.cwd(), loader:'tsx'},
  bundle:true, platform:'node', format:'esm', packages:'external',
  plugins:[{name:'omit-styles',setup(plugin) {
    plugin.onResolve({filter:/\.css$/}, args => ({path:args.path, namespace:'css'}));
    plugin.onLoad({filter:/.*/, namespace:'css'}, () => ({contents:'', loader:'empty'}));
  }}],
  define:{'import.meta.env.BASE_URL':'"/vibe-improve/"'}, outfile,
});
const {LessonNotes, noteStyle, noteName, noteExcerpt} = await import(pathToFileURL(outfile).href);
const block = {id:'pdf',kind:'resource',title:'Attention.pdf',collapsed:false,records:[]};
const content = text => ({type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]});
const record = {id:'quick',kind:'note',title:'',source:{page:2,quote:'Masked self-attention'},messages:[],collapsed:true,content:content('屏蔽未来的词')};
const quick = {block,record};
const long = {block,record:{...record,id:'long',noteStyle:'long',title:'学习记录',content:content('段落'.repeat(500))}};
const render = props => renderToStaticMarkup(createElement(LessonNotes, {
  language:'zh-CN',notes:[quick,long],status:'已保存',disabled:false,canDelete:true,canAsk:true,draft:false,...props,
}));

test('legacy notes derive a mode and display label without changing the stored record', () => {
  assert.equal(noteStyle(record),'quick');
  assert.equal(noteStyle({...record, content:long.record.content}),'long');
  assert.equal(noteStyle({...record, source:undefined}),'long');
  assert.equal(noteStyle({...record, noteStyle:'long'}),'long');
  assert.equal(noteStyle({...long.record, noteStyle:'quick'}),'quick');
  assert.equal(noteName(record,'zh-CN'),'屏蔽未来的词');
  assert.equal(noteName({...record,content:undefined},'en'),record.source.quote);
  assert.equal(record.noteStyle,undefined);
  assert.equal(noteExcerpt(long.record.content,Infinity).length,1000);
});

test('the lesson index shows searchable, bounded previews and unambiguous source locations', () => {
  const video = {block:{...block,title:'Video.mp4'},record:{...record,id:'media',source:{quote:'',startMs:0}}};
  const html = render({notes:[quick,long,video]});
  for (const text of ['type="search"', '速记','长笔记','Attention.pdf','第 2 页', 'Masked self-attention', 'Video.mp4','0:00','学习记录']) assert.ok(html.includes(text),text);
  assert.equal(html.match(/class="lesson-note-card"/g)?.length,3);
  assert.ok(!html.includes('段落'.repeat(100)));
  assert.doesNotMatch(render({notes:[]}), /type="search"/);
});

test('writing keeps the original quote and locator in both modes, with long-form tools only on long notes', () => {
  const short = render({active:quick});
  const full = render({active:long,language:'en'});
  for (const html of [short,full]) {
    assert.match(html,/lesson-note-locate/);
    assert.match(html,/Masked self-attention/);
    assert.match(html,/lesson-note-body/);
  }
  assert.doesNotMatch(short,/lesson-note-title|lesson-rich-toolbar/);
  assert.match(full,/lesson-note-title/);
  assert.match(full,/lesson-rich-toolbar/);
  assert.match(full,/p\. 2/);
  assert.match(full,/View source/);
  assert.doesNotMatch(render({active:quick,draft:true}), /aria-label="删除笔记"/);
});
