import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';

await mkdir('tmp/checks/lesson-workbench-materials',{recursive:true});
const directory=await mkdtemp(resolve('tmp/checks/lesson-workbench-materials/run-'));
const outfile=join(directory,'materials.mjs');
await build({entryPoints:['apps/local-ui/src/lesson/workbench-materials.ts'],outfile,bundle:true,platform:'node',format:'esm',packages:'external'});
const {selectedLessonMaterials,lessonQuestionReferences}=await import(pathToFileURL(outfile).href);
const resource=(id,version='1',removed=false)=>({id,version,removed,name:id+'.pdf',format:'pdf'});
const r=id=>({id,kind:'resource',resource:{id,version:'1'},records:[],collapsed:false});
const text={id:'prose',kind:'text',records:[],collapsed:false};
const report={added:1,duplicates:1,overLimit:0,invalidLines:[],skipped:0,scanLimited:false};

test('the material chooser returns the exact accepted and duplicate resource IDs, not unrelated refresh results',()=>{
  const items=[resource('previous'),resource('new'),resource('other'),resource('removed','1',true)];
  assert.deepEqual(selectedLessonMaterials({...report,selected:[{id:'new',version:'1'},{id:'previous',version:'1'},{id:'new',version:'1'},{id:'removed',version:'1'}]},items,new Set(['previous/1'])).map(item=>item.id),['new','previous']);
  assert.deepEqual(selectedLessonMaterials({...report,selected:[]},items,new Set()).map(item=>item.id),[]);
  assert.deepEqual(selectedLessonMaterials(report,items,new Set(['previous/1','other/1'])).map(item=>item.id),['new']);
});

test('file-only questions use real block references and follow-up merge keeps prior locations',()=>{
  const blocks=[text,r('file-a'),r('file-b'),r('file-c')];
  const previous={references:[{blockId:'file-b',source:{quote:'earlier selection',page:2}}]};
  const result=lessonQuestionReferences(blocks,'file-a',previous,{blockId:'file-a',source:{quote:'new selection',page:1}},['file-a','file-b','file-c','file-c']);
  assert.deepEqual(result.primarySource,{quote:'new selection',page:1});
  assert.deepEqual(result.references,[...previous.references,{blockId:'file-c',source:{quote:''}}]);
  assert.deepEqual(previous.references,[{blockId:'file-b',source:{quote:'earlier selection',page:2}}]);
  const files=lessonQuestionReferences(blocks,'prose',undefined,null,['file-a','file-b']);
  assert.deepEqual(files.references.map(ref=>ref.blockId),['file-a','file-b']);
});

test('missing material or too many references leaves the unsent draft and all historical references intact',()=>{
  assert.throws(()=>lessonQuestionReferences([text,r('a')],'prose',undefined,null,['missing']),/LESSON_REFERENCE_UNAVAILABLE/);
  assert.throws(()=>lessonQuestionReferences([text],'prose',undefined,{blockId:'missing',source:{quote:'quote'}},[]),/LESSON_REFERENCE_UNAVAILABLE/);
  const blocks=[text,...Array.from({length:31},(_,i)=>r('file-'+i))];
  const references=blocks.slice(1,31).map(block=>({blockId:block.id,source:{quote:''}}));
  const previous={references};
  assert.throws(()=>lessonQuestionReferences(blocks,'prose',previous,null,['file-30']),/LESSON_REFERENCE_LIMIT/);
  assert.equal(previous.references.length,30);
  assert.deepEqual(lessonQuestionReferences(blocks,'prose',previous,null,['file-0']).references,references);
});
