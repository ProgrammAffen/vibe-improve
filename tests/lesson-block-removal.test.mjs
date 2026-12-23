import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {emptyLessonWorkspace,nextLessonWorkspace,recoverLessonWorkspace,validateLessonWorkspace} from '../packages/domain/lesson-workspace.mjs';

await mkdir('tmp/checks/lesson-block-removal',{recursive:true});
const directory=await mkdtemp(resolve('tmp/checks/lesson-block-removal/run-'));
const outfile=join(directory,'materials.mjs');
await build({entryPoints:['apps/local-ui/src/lesson/workbench-materials.ts'],outfile,bundle:true,platform:'node',format:'esm',packages:'external'});
const {lessonBlockRemovalIds,removeLessonBlocks,rememberInitialMaterialSources,refreshLessonBlockResource}=await import(pathToFileURL(outfile).href);

const identity={projectId:'proj_12345678-1234-4234-8234-123456789abc',routeId:'route_one',nodeId:'node_one'};
const uuid=n=>`12345678-1234-4234-8234-${String(n).padStart(12,'0')}`;
const resource=(n,name='Guide')=>({id:uuid(n),version:uuid(100+n),name});
const ref=n=>({id:uuid(n),version:uuid(100+n)});
const resourceBlock=(id,n,extra={})=>({id,kind:'resource',resource:ref(n),title:'Guide',collapsed:true,records:[],...extra});
const note=(id,title='My notes')=>({id,kind:'note',title,messages:[],collapsed:true,
  content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Some notes'}]}]}});
const question=(id,extra={})=>({id,kind:'question',title:'Why?',collapsed:true,
  messages:[{id:`${id}-m1`,role:'user',text:'Why?'},{id:`${id}-m2`,role:'assistant',provider:'codex',status:'complete',text:'Explanation'}],...extra});
const quote=blockId=>({blockId,source:{quote:'Quoted text'}});

test('removing a previously folded webpage card removes the card and its own records, without changing unrelated content or resource identity',()=>{
  const web=resourceBlock('web',1,{records:[note('web-note'),question('web-question',{noteId:'web-note',
    source:{quote:'An excerpt',web:{url:'https://example.org/guide',prefix:'',suffix:''}}})]});
  const pdf=resourceBlock('pdf',2);
  const text={id:'text',kind:'text',collapsed:false,content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Keep this'}]}]},
    records:[note('text-note'),question('text-question',{noteId:'text-note',references:[quote('web'),quote('pdf')]})]};
  const original=nextLessonWorkspace(emptyLessonWorkspace(identity),identity,0,{...emptyLessonWorkspace(identity),blocks:[web,pdf,text]});
  const snapshot=structuredClone(original.blocks);
  const ids=lessonBlockRemovalIds(original.blocks,'web');
  assert.deepEqual([...ids],['web']);
  const remaining=removeLessonBlocks(original.blocks,ids);
  assert.deepEqual(remaining.map(block=>block.id),['pdf','text']);
  assert.equal(remaining[0],original.blocks[1]);
  assert.deepEqual(remaining[1],{...text,records:[text.records[0],{...text.records[1],references:[quote('pdf')]}]});
  assert.deepEqual(original.blocks,snapshot,'removal must not mutate the undo snapshot or original material reference');
  const saved=nextLessonWorkspace(original,identity,original.revision,{...original,blocks:remaining});
  assert.deepEqual(recoverLessonWorkspace(saved,identity).blocks,remaining,'removed blocks do not exist in the persisted document');
  assert.deepEqual(validateLessonWorkspace({...saved,blocks:snapshot},identity).blocks,snapshot,'the structural snapshot remains a valid undo target');
});

test('removing a grouped gallery selects all image placements and prunes cross-block references even to non-leading images',()=>{
  const images=[resourceBlock('image-one',3,{galleryId:'gallery-01'}),resourceBlock('image-two',4,{galleryId:'gallery-01',records:[note('image-note')]})];
  const separate=resourceBlock('other-image',5,{galleryId:'gallery-02',records:[question('other-question',{references:[quote('image-one'),quote('image-two')]})]});
  const link={id:'web-link',kind:'link',url:'https://example.org/notes',collapsed:false,records:[]};
  const before=[images[0],separate,images[1],link];
  for(const target of ['image-one','image-two']){
    const ids=lessonBlockRemovalIds(before,target);
    assert.deepEqual([...ids],['image-one','image-two']);
    const remaining=removeLessonBlocks(before,ids);
    assert.deepEqual(remaining.map(block=>block.id),['other-image','web-link']);
    assert.deepEqual(remaining[0].records[0].references,[]);
    assert.equal(remaining[1],link);
    assert.doesNotThrow(()=>validateLessonWorkspace({...emptyLessonWorkspace(identity),blocks:remaining}));
  }
  assert.equal(removeLessonBlocks(before,lessonBlockRemovalIds(before,'missing')),before,'a stale menu action must not modify the document');
  assert.deepEqual(removeLessonBlocks(before,lessonBlockRemovalIds(before,'web-link')).map(block=>block.id),['image-one','other-image','image-two']);
});

test('the first delayed scoped and inherited library responses are only baselines on a saved lesson, not newly inserted cards',()=>{
  const firstScoped=resource(1),firstInherited=resource(2),laterScoped=resource(3),laterInherited=resource(4);
  const state={existing:true,scoped:false,inherited:false},known=new Set();
  const key=item=>item.id+'/'+item.version;
  rememberInitialMaterialSources(state,known,undefined,undefined);
  assert.deepEqual(state,{existing:true,scoped:false,inherited:false});
  rememberInitialMaterialSources(state,known,undefined,[firstInherited]);
  assert.deepEqual(state,{existing:true,scoped:false,inherited:true});
  assert.deepEqual([...known],[key(firstInherited)]);
  rememberInitialMaterialSources(state,known,[firstScoped],[firstInherited,laterInherited]);
  assert.deepEqual([...known],[key(firstInherited),key(firstScoped)]);
  assert.deepEqual(state,{existing:true,scoped:true,inherited:true});
  rememberInitialMaterialSources(state,known,[firstScoped,laterScoped],[firstInherited,laterInherited]);
  assert.deepEqual([firstScoped,laterScoped,firstInherited,laterInherited].filter(item=>!known.has(key(item))),[laterScoped,laterInherited],
    'the previously removed material placements stay removed while genuine later additions can be placed');
});

test('a fresh lesson still sees both library sources as additions, and an initially empty existing catalogue allows later imports',()=>{
  const item=resource(1),key=item.id+'/'+item.version;
  const fresh={existing:false,scoped:false,inherited:false},freshKnown=new Set();
  rememberInitialMaterialSources(fresh,freshKnown,[item],[item]);
  assert.equal(freshKnown.has(key),false,'first loads must populate a new lesson');
  const saved={existing:true,scoped:false,inherited:false},savedKnown=new Set();
  rememberInitialMaterialSources(saved,savedKnown,[],[]);
  assert.deepEqual(saved,{existing:true,scoped:true,inherited:true});
  rememberInitialMaterialSources(saved,savedKnown,[item],[]);
  assert.equal(savedKnown.has(key),false,'a later import after a truly empty initial catalogue remains new');
});

test('refreshing a source changes only the chosen card version and retains all study records and other placements',()=>{
  const original=resourceBlock('json',1,{title:'package-lock.json',records:[note('json-note'),question('json-question',{noteId:'json-note'})]});
  const another=resourceBlock('other-placement',1,{records:[question('other-question')]});
  const related={id:'text',kind:'text',collapsed:false,records:[question('reference-question',{references:[quote('json')]})]};
  const current=[original,another,related];
  const updated=refreshLessonBlockResource(current,'json',ref(1),ref(2));
  assert.deepEqual(updated[0],{...original,resource:ref(2)});
  assert.equal(updated[0].records,original.records);
  assert.equal(updated[1],another);
  assert.equal(updated[2],related);
  assert.equal(refreshLessonBlockResource(updated,'json',ref(1),ref(3)),updated,'late refresh must not overwrite a newer selection');
  assert.equal(refreshLessonBlockResource(current,'json',ref(1),ref(1)),current,'repeat refresh is idempotent');
  const workspace=nextLessonWorkspace(emptyLessonWorkspace(identity),identity,0,{...emptyLessonWorkspace(identity),blocks:updated});
  assert.deepEqual(recoverLessonWorkspace(workspace,identity).blocks,updated);
});
