import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {createPlanning, appendUser, applyEdit, applyProposal, discardProposal, undoEditor, redoEditor, setRouteMaterial, cancelPlanningRequest, validatePlanning} from '../packages/domain/planning.mjs';

await mkdir('tmp/checks/route-material-preview', {recursive: true});
const dir = await mkdtemp('tmp/checks/route-material-preview/run-');
const outfile = resolve(dir, 'ui.mjs');
// Observe the editor's actual send callback without replacing the composer or its message renderer.
await build({
  stdin: {resolveDir: process.cwd(), loader: 'tsx', contents: `
    export {RouteEditorSurface} from './apps/local-ui/src/components/RouteEditor';
    export {composer} from './apps/local-ui/src/components/PlanningConversation';
    export {createElement} from 'react';
    export {renderToStaticMarkup} from 'react-dom/server';
  `},
  bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', loader: {'.css': 'empty'},
  define: {'import.meta.env.BASE_URL': '"/vibe-improve/"'}, outfile,
  plugins: [{name: 'observe-composer', setup(plugin) {
    plugin.onResolve({filter: /\/PlanningConversation$/}, () => ({path: 'composer', namespace: 'observe'}));
    plugin.onLoad({filter: /.*/, namespace: 'observe'}, () => ({resolveDir: process.cwd(), loader: 'tsx', contents: `
      import {PlanningComposer as Original} from './apps/local-ui/src/components/PlanningConversation.tsx';
      export {PlanningMessages} from './apps/local-ui/src/components/PlanningConversation.tsx';
      export const composer = {};
      export function PlanningComposer(props) {
        composer.send = props.onSend;
        return <Original {...props} />;
      }
    `}));
  }}],
});
const {RouteEditorSurface, composer, createElement, renderToStaticMarkup} = await import(pathToFileURL(outfile));
const project = 'proj_12345678-1234-4234-8234-123456789abc';
const lesson = id => ({id, title: 'Lesson ' + id, objectives: [{id: 'goal_' + id, description: 'Explain ' + id}], prerequisites: [], estimatedMinutes: 20});
function initial() {
  return createPlanning(project, 'codex', 'en', {format: 'vibe-improve.route', schemaVersion: 2, id: 'route', revision: 1,
    title: 'Sample', locale: 'en', sourceLanguage: 'en', chapters: [
      {id: 'chapter', title: 'Basics', stageGoal: 'Review the basics.', nodes: [lesson('one'), lesson('two')]},
    ]});
}
const link = {action: 'add', kind: 'lesson', targetId: 'one', id: crypto.randomUUID(), version: crypto.randomUUID(),
  name: 'Reference', url: 'https://example.org/guide/start?part=one#chapter'};
const chapter = {action: 'add', kind: 'chapter', targetId: 'chapter', id: crypto.randomUUID(), version: crypto.randomUUID(),
  name: 'Guide.pdf', segmentId: 's23'};
const remove = {action: 'remove', kind: 'lesson', targetId: 'one', id: crypto.randomUUID(), version: crypto.randomUUID(),
  name: 'Old notes.md', direct: 'yes'};
function proposal(materialEdits, mutate) {
  const state = appendUser(initial(), 'Update resources', 'user1', 'request1', 0);
  const route = mutate ? structuredClone(state.routeDraft) : null;
  mutate?.(route);
  return applyEdit(state, {reply: 'Please review.', route, materialEdits}, 'request1', state.revision);
}
function render(state, language = 'en', extra = {}) {
  return renderToStaticMarkup(createElement(RouteEditorSurface, {state, route: state.routeDraft, language, ...extra}));
}
function preview(html) {
  const match = html.match(/<details[^>]+data-change-status=[\s\S]*?<\/details>/);
  assert.ok(match, 'expected a change preview');
  return match[0];
}

test('an unfinished new chapter and its resources travel together without leaking metadata into the route', () => {
  const pending = proposal([{...chapter, targetId:'new'}], route => {
    route.chapters.push({id:'new', title:'', stageGoal:'', nodes:[]});
  });
  assert.equal(pending.routeMaterials, undefined);
  const adopted = applyProposal(pending, pending.revision);
  assert.equal(adopted.routeMaterials[0].links[0].targetId, 'new');
  const restored = undoEditor(validatePlanning(structuredClone(adopted)), adopted.revision);
  assert.equal(restored.routeMaterials, undefined);
  assert.equal(restored.routeDraft.chapters.length, 1);
  assert.ok(!Object.hasOwn(restored.routeDraft, 'materialEdits'));
  const again = redoEditor(restored, restored.revision);
  assert.deepEqual(again.routeMaterials, adopted.routeMaterials);
  assert.deepEqual(again.routeDraft.chapters, adopted.routeDraft.chapters);
  assert.ok(!Object.hasOwn(again.routeDraft, 'materialEdits'));
});

test('history preserves AI excerpt provenance and a subsequent manual change has its own undo step', () => {
  const state = initial();
  const {name, action, ...source} = chapter;
  state.routeMaterials = [{routeId:'route', links:[{...source, origin:'ai'}]}];
  const request = appendUser(state, 'Move this excerpt', 'm1', 'r1', state.revision);
  const pending = applyEdit(request, {reply:'Move it',materialEdits:[
    {...chapter, action:'remove'}, {...chapter, kind:'lesson', targetId:'two'}
  ]}, 'r1', request.revision);
  const adopted = applyProposal(pending, pending.revision);
  const manual = setRouteMaterial(adopted, 'route', {kind:'lesson', targetId:'one', origin:'editor', id:link.id, version:link.version}, true, adopted.revision);
  const first = undoEditor(manual, manual.revision);
  assert.deepEqual(first.routeMaterials, adopted.routeMaterials);
  const second = undoEditor(first, first.revision);
  assert.deepEqual(second.routeMaterials, state.routeMaterials);
  assert.deepEqual(redoEditor(second, second.revision).routeMaterials, adopted.routeMaterials);
});

test('unknown targets, forged attachment IDs and payloads never enter a proposal', () => {
  const {url, ...library} = link;
  const state = appendUser(initial(), 'Update', 'm1', 'r1', 0);
  const before = structuredClone(state);
  for (const edits of [[link,link], [{...link,targetId:'missing'}], [{...link,url:'file:///a'}],
      [{...library,path:'/tmp/document'}], [{...library,attachmentId:crypto.randomUUID()}],
      [{...library,action:'remove'}], [{...library,segmentId:'one'}]]) {
    assert.throws(()=>applyEdit(state,{reply:'Change',materialEdits:edits},'r1',state.revision), /PLANNING_/);
    assert.deepEqual(state,before);
  }
});

test('retry keeps the original selection but a new selection is a separate message', () => {
  const selection={chapterId:'chapter',nodeId:'one'};
  const ask=(state,id,target)=>appendUser(state,'Add it here','m'+id,'r'+id,state.revision,undefined,null,null,null,target);
  const first=ask(initial(),1,selection);
  const second=ask(cancelPlanningRequest(first,'r1',first.revision),2,selection);
  assert.deepEqual(second.messages.map(m=>m.selection),[selection]);
  const retry=cancelPlanningRequest(second,'r2',second.revision);
  assert.equal(ask(retry,3,{chapterId:'chapter',nodeId:'two'}).messages.length,2);
  assert.throws(()=>ask(retry,3,{chapterId:'missing'}),/TARGET_UNAVAILABLE/);
});

test('material-only changes show chapter and lesson names, full URL, removed file and segment in both locales', () => {
  const state = proposal([link, remove, chapter]);
  for (const language of ['en', 'zh-CN']) {
    const html = preview(render(state, language));
    assert.match(html, /data-change-status="pending"/);
    assert.equal(html.match(/class="route-change-item"/g)?.length, 2);
    assert.match(html, /1\.1 <\/span>Lesson one/);
    assert.match(html, /01 <\/span>Basics/);
    for (const text of [link.name, link.url, chapter.name, remove.name, 's23', ...(language === 'en'
      ? ['Add resources', 'Remove resources', 'Segment', 'Apply', 'Discard'] : ['添加资料', '移除资料', '片段', '采用修改', '放弃'])]) {
      assert.ok(html.includes(text), text);
    }
    assert.doesNotMatch(html, /章节内容相同|Lesson content is unchanged|<iframe|<a\b/);
    assert.ok(!html.includes(link.id) && !html.includes(link.version));
  }
  const applied = validatePlanning(JSON.parse(JSON.stringify(applyProposal(state, state.revision))));
  const historical = preview(render(applied));
  assert.match(historical, /data-change-status="applied"/);
  assert.ok(historical.includes(link.url) && historical.includes(remove.name));
  assert.doesNotMatch(historical, /class="route-change-actions"/);
  const discarded = render(discardProposal(state, state.revision));
  assert.match(discarded, /Changes not applied/);
  assert.doesNotMatch(discarded, /data-change-status=/);
});

test('a moved or renamed lesson and its resources share one preview entry at the proposed position', () => {
  const state = proposal([link], route => {
    route.chapters[0].nodes[0].title = 'Updated';
    route.chapters[0].nodes.reverse();
  });
  const html = preview(render(state));
  assert.equal(html.match(/1\.2 <\/span>Updated/g)?.length, 1);
  assert.match(html, /1\.2 <\/span>Updated[\s\S]*?data-change-field="title"[\s\S]*?data-change-field="materials"/);
});

test('studied lessons and their chapter block resource edits without locking unrelated lessons', () => {
  for (const [edit, expected] of [[link, true], [remove, true], [chapter, true], [{...link, targetId: 'two'}, false]]) {
    const html = preview(render(proposal([edit]), 'en', {studiedNodeIds: new Set(['one'])}));
    assert.equal(html.includes('cannot be applied'), expected);
    const buttons = [...html.matchAll(/<button\b([^>]*)>/g)];
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0][1].includes('disabled'), expected);
    assert.ok(!buttons[1][1].includes('disabled'));
  }
});

test('composer sends current selection separately from explicit mentions, target and attachments', async () => {
  let args;
  render(initial(), 'en', {onSend: (...values) => {args = values;}});
  const mentions = [{token: '@Lesson1.2', target: {chapterId: 'chapter', nodeId: 'two'}}];
  const files = [{id: crypto.randomUUID(), kind: 'document', name: 'Notes.md'}];
  await composer.send('Attach to @Lesson1.2', mentions, files);
  assert.deepEqual(args, ['Attach to @Lesson1.2', mentions, undefined, files, {chapterId: 'chapter', nodeId: 'one'}]);
});

test('undo and redo respect newly recorded learning progress for material-only changes', () => {
  const pending = proposal([chapter]);
  const saved = applyProposal(pending, pending.revision);
  const undone = undoEditor(saved, saved.revision);
  for (const [state, action] of [[saved, 'Undo'], [undone, 'Redo']]) {
    const button = props => render(state, 'en', props).match(new RegExp('<button[^>]+aria-label="' + action + '"[^>]*>'))[0];
    assert.doesNotMatch(button({}), /disabled/);
    assert.match(button({studiedNodeIds: new Set(['two'])}), /disabled/);
  }
});

test('removing the same visible file from both lesson and route shows one preview row', () => {
  const state = initial();
  const {name, action, direct, ...ref} = remove;
  state.routeMaterials = [{routeId: state.routeDraft.id, links: [{...ref, origin: 'editor'}]}];
  const request = appendUser(state, 'Detach notes', 'user1', 'request1', 0);
  const pending = applyEdit(request, {reply: 'Review', materialEdits: [remove, {name, action, ...ref}]}, 'request1', request.revision);
  assert.equal(preview(render(pending)).split(name).length, 2);
});
