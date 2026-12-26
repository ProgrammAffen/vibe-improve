import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {createPlanning,openEditor,saveEditor,confirmRoute,undoEditor} from '../packages/domain/planning.mjs';
import {routeIssues} from '../packages/domain/route-validation.mjs';

await mkdir('tmp/checks/prelearning-settings',{recursive:true});
const dir=await mkdtemp('tmp/checks/prelearning-settings/ui-'),bundle=resolve(dir,'ui.mjs');
const browserDependencies={name:'browser-assets-for-ssr',setup(plugin){
  // CSS and PDF workers belong to the browser. Keep the component assertions
  // real while preventing Node from trying to execute those browser modules.
  plugin.onResolve({filter:/\.css$/},args=>({path:args.path,namespace:'test-css'}));
  plugin.onLoad({filter:/.*/,namespace:'test-css'},()=>({contents:'',loader:'js'}));
  plugin.onResolve({filter:/\?url$/},args=>({path:args.path,namespace:'test-url'}));
  plugin.onLoad({filter:/.*/,namespace:'test-url'},()=>({contents:'export default "/test/pdf.worker.mjs";',loader:'js'}));
  plugin.onResolve({filter:/^pdfjs-dist$/},args=>({path:args.path,namespace:'test-pdf'}));
  plugin.onLoad({filter:/.*/,namespace:'test-pdf'},()=>({contents:'export const GlobalWorkerOptions = {}; export function getDocument() { throw new Error("PDF rendering requires a browser"); } export class TextLayer {}',loader:'js'}));
}};
await build({stdin:{contents:`export {RouteSourceSurface} from './apps/local-ui/src/components/RouteSourcePage.tsx';export {RouteEditorSurface} from './apps/local-ui/src/components/RouteEditor.tsx';export {default as LessonPage} from './apps/local-ui/src/components/LessonPage.tsx';export {default as LegacyLessonContent} from './apps/local-ui/src/components/LegacyLessonContent.tsx';export {renderToStaticMarkup} from 'react-dom/server';export {createElement} from 'react';`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',format:'esm',packages:'external',plugins:[browserDependencies],loader:{'.css':'empty'},define:{'import.meta.env.BASE_URL':'"/vibe-improve/"'},outfile:bundle});
const {RouteSourceSurface,RouteEditorSurface,LessonPage,LegacyLessonContent,renderToStaticMarkup,createElement}=await import(pathToFileURL(bundle).href);
const project='proj_12345678-1234-4234-8234-123456789abc';
const route=()=>({format:'vibe-improve.route',schemaVersion:2,id:'synthetic',revision:1,title:'Synthetic plan',locale:'en',sourceLanguage:'en',chapters:[{id:'chapter',title:'Tools',stageGoal:'Use a tool.',nodes:[{id:'lesson',title:'Tool input',objectives:[{id:'goal',description:'Choose valid input and explain its role.'}],prerequisites:[],estimatedMinutes:30}]}]});
const no=()=>{};
const editor=(state,language,extra={})=>renderToStaticMarkup(createElement(RouteEditorSurface,{state,route:state.routeDraft,language,onRoute:no,onSave:no,onConfirm:no,onSend:()=>false,onCancel:no,onApply:no,onDiscard:no,onUndo:no,onPrevious:no,onHome:no,...extra}));

function actionDisabled(html,label){
 const button=[...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].find(([, ,body])=>body.replace(/<[^>]*>/g,'').trim()===label);
 assert.ok(button,'Expected a visible button for '+label+' without opening a menu');
 return /\bdisabled=/.test(button[1]);
}

test('AI route planning is separate from the editor assistant in both languages',()=>{
 for(const [language,planning,assistance,agent,model,addChapter,addLesson] of [
  ['zh-CN','AI 规划路线','AI 辅助','智能体','模型','添加大章','添加小节'],
  ['en','AI route planning','AI assistance','Agent','Model','Add chapter','Add lesson']
 ]){
  for(const canUseAI of [false,true]){
   const source=renderToStaticMarkup(createElement(RouteSourceSurface,{language,source:'create',ai:true,canUseAI,onAI:no,onNext:no,onSource:no,onHome:no,onPrevious:no,onPreview:no}));
   assert.ok(source.includes('>'+planning+'</label>'));
   assert.ok(source.includes('role="switch" aria-label="'+planning+'" aria-checked="'+canUseAI+'"'));
   assert.equal(/role="switch"[^>]*disabled/.test(source),!canUseAI);
   assert.ok(!source.includes(assistance));
  }
  for(const provider of [null,'codex']){
   const initial=createPlanning(project,provider,language);
   const empty=provider?openEditor(initial,initial.revision):initial;
   for(const state of [empty,createPlanning(project,provider,language,route())]){
    const html=editor(state,language,{onProvider:no,onOptions:no});
    const aside=html.match(/<aside class="route-editor-assistant"[\s\S]*?<\/aside>/)?.[0];
    assert.ok(aside?.includes('<h2>'+assistance+'</h2>'));
    assert.ok(aside.includes('role="combobox" aria-label="'+agent+'"'));
    assert.equal(aside.includes('aria-label="'+model+'"'),Boolean(provider));
    assert.equal(/<textarea[^>]*name="planning-reply"[^>]*disabled/.test(aside),!provider);
    assert.equal(html.split('role="combobox" aria-label="'+agent+'"').length,2);
    assert.doesNotMatch(html.split('<footer class="route-editor-footer">')[1].split('</footer>')[0],/combobox|planning-dropdown/);
    if(state.routeDraft.chapters.length){
     assert.equal(actionDisabled(html,addChapter),false);
     assert.equal(actionDisabled(html,addLesson),false);
    }
   }
  }
 }
});

test('manual routes expose the first chapter, subsequent chapters and lessons without an agent',()=>{
 for(const [language,first,addChapter,addLesson] of [
  ['zh-CN','创建第一章','添加大章','添加小节'],
  ['en','Create first chapter','Add chapter','Add lesson']
 ]){
  let state=createPlanning(project,null,language);
  assert.equal(actionDisabled(editor(state,language),first),false);
  assert.equal(actionDisabled(editor(state,language,{learningRead:'loading'}),first),true);
  const chapter=route().chapters[0];
  state=saveEditor(state,{...state.routeDraft,title:'Tools',chapters:[{...chapter,nodes:[]}]},state.revision);
  const emptyChapter=editor(state,language);
  assert.equal(actionDisabled(emptyChapter,addChapter),false);
  assert.equal(actionDisabled(emptyChapter,addLesson),false);
  for(const blocked of [{busy:true},{learningRead:'failed'}]){
   const html=editor(state,language,blocked);
   assert.equal(actionDisabled(html,addChapter),true);
   assert.equal(actionDisabled(html,addLesson),true);
  }
  state=saveEditor(state,{...state.routeDraft,chapters:[chapter]},state.revision);
  assert.equal(actionDisabled(editor(state,language),addLesson),false);
  const confirmed=confirmRoute(state,state.revision);
  assert.equal(confirmed.provider,null);
  assert.equal(confirmed.confirmedRevision,state.routeDraft.revision);
 }
});

test('manual add buttons observe chapter, per-chapter lesson and route limits',()=>{
 const state=createPlanning(project,null,'en'),chapter=route().chapters[0];
 function render(counts){
  const chapters=counts.map((count,ci)=>({...chapter,id:'c'+ci,nodes:Array.from({length:count},(_,ni)=>({
   ...chapter.nodes[0],id:'n'+ci+'_'+ni,objectives:[{id:'o'+ci+'_'+ni,description:'Test'}]
  }))}));
  return editor(state,'en',{route:{...state.routeDraft,title:'Test',chapters}});
 }
 assert.equal(actionDisabled(render(Array(24).fill(1)),'Add chapter'),true);
 assert.equal(actionDisabled(render([64]),'Add lesson'),true);
 assert.equal(actionDisabled(render([1,...Array(7).fill(64),63]),'Add lesson'),true);
});

test('started lesson protection remains read only without a clear-records-and-edit action',()=>{
 const state=createPlanning(project,'codex','en',route());
 for(const language of ['zh-CN','en']){
  const html=editor(state,language,{studiedNodeIds:new Set(['lesson']),onResetLearning:no});
  assert.doesNotMatch(html,/清空学习记录并编辑|Clear progress &amp; edit|清空学习记录后可|Clear learning progress from/);
  assert.match(html,language==='en'?/aria-description="Learning progress recorded · Read only"/:/aria-description="已有学习进度 · 只读"/);
  assert.match(html,/readonly=""/i);
  assert.match(html,language==='en'?/Learning progress recorded · Read only/:/已有学习进度 · 只读/);
 }
});

test('planning settings expose requirement without premature quiz or review controls',()=>{
  const state=createPlanning(project,'codex','en',route());
  const before=structuredClone(state);
  for(const language of ['zh-CN','en']){
    const html=editor(state,language);
    assert.match(html,/data-route-field="requirement"/);
    assert.match(html,/data-route-field="description"/);
    assert.doesNotMatch(html,/data-route-section="assessment"|data-route-field="task"|data-route-field="answer"|data-route-field="reviewCriteria"/);
    assert.doesNotMatch(html,/AI生成测验|Generate quiz|启用验收|Enable assessment|启用复习|Enable review/);
  }
  assert.deepEqual(state,before);
  assert.equal(confirmRoute(state,state.revision).confirmedRevision,state.routeDraft.revision);
});

test('legacy follow-up content stays intact and readable in the lesson',()=>{
  const original=route(),node=original.chapters[0].nodes[0];
  node.assessment={task:'Legacy quiz question.',answer:'Legacy grading guidance.',objectiveIds:['goal']};
  node.review={content:'Legacy review content.',passCriteria:['Legacy correct-answer criterion.']};
  let state=createPlanning(project,null,'en',original);
  const changed=structuredClone(state.routeDraft);changed.chapters[0].nodes[0].requirement='optional';
  state=saveEditor(state,changed,state.revision);
  for(const language of ['zh-CN','en']){
    const html=editor(state,language);
    assert.doesNotMatch(html,/data-route-field="task"|data-route-field="answer"|data-route-field="reviewCriteria"/);
    const page=renderToStaticMarkup(createElement(LessonPage,{chapter:original.chapters[0],node,language,completed:false,busy:false,error:'',onComplete:no,onMap:no,onHome:no}));
    assert.match(page,/Legacy quiz question/);assert.match(page,/Legacy grading guidance/);assert.match(page,/Legacy review content/);assert.match(page,/Legacy correct-answer criterion/);
    const folded=renderToStaticMarkup(createElement(LegacyLessonContent,{node,language,collapsible:true}));
    assert.match(folded,/<details class="lesson-assessment notebook-legacy-followup">/);
    assert.match(folded,/<details class="lesson-review notebook-legacy-followup">/);
    assert.match(folded,/Legacy quiz question/);assert.match(folded,/Legacy grading guidance/);assert.match(folded,/Legacy review content/);assert.match(folded,/Legacy correct-answer criterion/);
  }
  assert.deepEqual(state.routeDraft.chapters[0].nodes[0].assessment,node.assessment);
  assert.deepEqual(state.routeDraft.chapters[0].nodes[0].review,node.review);
});

test('incomplete legacy content has an explicit reversible recovery rather than an invisible confirmation blocker',()=>{
  let state=createPlanning(project,null,'en',route());
  const draft=structuredClone(state.routeDraft);
  draft.chapters[0].nodes[0].assessment={task:'',answer:'',objectiveIds:['goal']};
  draft.chapters[0].nodes[0].review={content:'',passCriteria:['']};
  state=saveEditor(state,draft,state.revision);
  assert.ok(routeIssues(state.routeDraft).length);
  for(const language of ['zh-CN','en'])assert.match(editor(state,language),/data-route-field="legacyFollowup"/);
  const clean=structuredClone(state.routeDraft);
  delete clean.chapters[0].nodes[0].assessment;delete clean.chapters[0].nodes[0].review;
  const saved=saveEditor(state,clean,state.revision);
  assert.equal(confirmRoute(saved,saved.revision).confirmedRevision,saved.routeDraft.revision);
  const restored=undoEditor(saved,saved.revision);
  assert.deepEqual(restored.routeDraft.chapters[0].nodes[0].assessment,draft.chapters[0].nodes[0].assessment);
  assert.deepEqual(restored.routeDraft.chapters[0].nodes[0].review,draft.chapters[0].nodes[0].review);
});
