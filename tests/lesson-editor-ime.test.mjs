import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir,mkdtemp,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const directory='tmp/checks/lesson-editor-ime';
await mkdir(directory,{recursive:true});
const out=resolve(await mkdtemp(directory+'/ime-'),'ime.mjs');
await build({entryPoints:['apps/local-ui/src/lesson-editor/ime.ts'],bundle:true,platform:'node',format:'esm',outfile:out});
const {createRichEditorIme}=await import(pathToFileURL(out).href);
const view={};
const event=(overrides={})=>({
 key:'Enter',keyCode:13,isComposing:false,defaultPrevented:false,propagationStopped:false,
 preventDefault(){this.defaultPrevented=true},
 stopPropagation(){this.propagationStopped=true},
 ...overrides
});

test('rich editor prevents post-composition WebKit Enter from invoking keymaps or native paragraph insertion',()=>{
 const handlers=createRichEditorIme();
 assert.equal(handlers.compositionstart(view,{}),false,'ProseMirror still receives compositionstart');
 assert.equal(handlers.compositionend(view,{}),false,'ProseMirror still receives compositionend');
 const confirmation=event();
 assert.equal(handlers.keydown(view,confirmation),true);
 assert.equal(confirmation.defaultPrevented,true);
 assert.equal(confirmation.propagationStopped,true);
 const native=event({inputType:'insertParagraph'});
 assert.equal(handlers.beforeinput(view,native),true);
 assert.equal(native.defaultPrevented,true);
 handlers.keyup(view,event());
 const deliberate=event();assert.equal(handlers.keydown(view,deliberate),false);
 assert.equal(deliberate.defaultPrevented,false,'regular Enter remains available to rich editor keymaps');
});

test('confirmation key during active composition preserves candidate text but consumes only its native line break',()=>{
 const handlers=createRichEditorIme();
 handlers.compositionstart(view,{});
 const enter=event({isComposing:true,keyCode:229});
 assert.equal(handlers.keydown(view,enter),true);
 assert.equal(enter.defaultPrevented,false,'do not cancel the operating system candidate selection');
 for(const inputType of ['insertText','insertFromComposition','insertCompositionText']){
  const candidate=event({inputType,isComposing:true,data:'hello'});
  assert.equal(handlers.beforeinput(view,candidate),false);
  assert.equal(candidate.defaultPrevented,false);
 }
 handlers.compositionend(view,{});
 const native=event({inputType:'insertLineBreak'});assert.equal(handlers.beforeinput(view,native),true);
 assert.equal(native.defaultPrevented,true);
 handlers.keyup(view,event());
 assert.equal(handlers.keydown(view,event({shiftKey:true})),false);
 assert.equal(handlers.beforeinput(view,event({inputType:'insertLineBreak'})),false,'distinct Shift+Enter remains an ordinary rich-editor hard break');
});

test('composition state is scoped to an editor surface and clears on blur; actual workspaces wire the native guard',async()=>{
 const first=createRichEditorIme(),second=createRichEditorIme();
 first.compositionstart(view,{});
 assert.equal(second.keydown(view,event()),false);
 first.blur(view,{});
 assert.equal(first.keydown(view,event()),false);
 const [rich,notebook,planning]=await Promise.all([
  readFile('apps/local-ui/src/lesson-editor/RichEditor.tsx','utf8'),
  readFile('apps/local-ui/src/components/NotebookLesson.tsx','utf8'),
  readFile('apps/local-ui/src/components/PlanningConversation.tsx','utf8')
 ]);
 assert.match(rich,/useMemo\(createRichEditorIme, \[\]\)/);
 assert.match(rich,/handleDOMEvents:\s*\{\s*\.\.\.ime,/);
 assert.match(notebook,/listenImeBeforeInput\(field,ime\.current\)/);
 assert.match(notebook,/ref=\{setQuestionInput\}/);
 assert.match(notebook,/const setQuestionInput=useCallback\(\(field:HTMLTextAreaElement\|null\)=>\{\s*input\.current=field;/);
 assert.match(notebook,/if\s*\(ime\.current\.keyDown\(event\.nativeEvent\)\)\s*\{\s*if\(event\.key==="Enter"&&!composing\)event\.preventDefault\(\)/);
 assert.match(planning,/listenImeBeforeInput\(input,ime\.current\)/);
});
