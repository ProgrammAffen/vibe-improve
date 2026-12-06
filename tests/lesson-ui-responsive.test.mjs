import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const src = file => readFile('apps/local-ui/src/' + file, 'utf8');

test('game button interaction contrast uses light ink on a darkened plate, including learning themes', async () => {
  const buttons = await src('buttons.css');
  const theme = await src('components/lesson-desk.css');
  const dialogs = await src('dialogs.css');
  assert.match(buttons, /\.game-button\.game-button\{[^}]+--button-engaged-ink:var\(--button-ink-light\)/);
  assert.match(buttons, /\.game-button\.game-button--secondary\{[^}]+--button-art-hover:brightness\(\.50\)/);
  assert.match(theme, /\.notebook-header \.game-button\.game-button\.notebook-finish-button\s*\{[^}]*--button-rest-ink:var\(--nb-shell-deep\)/);
  assert.doesNotMatch(theme, /\.game-button--secondary\s+\.game-button-label\s*\{\s*color:/);
  assert.doesNotMatch(dialogs, /\.game-button--primary[^{}]*:focus-visible[^{}]*\{[^}]*color:#151310/);
});

test('learning toolbar can fold commands without removing their implementations', async () => {
  const toolbar = await src('lesson-editor/RichEditorToolbar.tsx');
  const css = await src('lesson-editor/rich-editor.css');
  assert.match(css, /container-type:\s*inline-size/);
  assert.match(css, /@container rich-toolbar \(max-width: 700px\)\s*\{\s*\.lesson-rich-toolbar \.lesson-rich-overflowable \{display:none;\}/);
  assert.match(toolbar, /const moreActions = \[\.\.\.formatting, \.\.\.blocks, \.\.\.insert, \.\.\.history, \.\.\.conversation\]/);
  assert.match(toolbar, /<GameSelect className="lesson-rich-more"/);
  assert.match(toolbar, /options=\{moreActions\.map/);
  assert.match(toolbar, /action\?\.run\(\)/);
});

test('learning workbench keeps both panes visible at every width, with fixed composer and themed focus', async () => {
  const page = await src('components/lesson-page.css');
  const theme = await src('components/lesson-desk.css');
  const notebook = await src('components/NotebookLesson.tsx');
  assert.doesNotMatch(page, /\.notebook-navigation > \.notebook-inline-action\s*\{\s*font-size:\s*0/);
  assert.doesNotMatch(page, /\.notebook-save > span\s*\{\s*display:\s*none/);
  assert.doesNotMatch(theme+page+notebook, /data-narrow-panel|notebook-narrow-switch/);
  assert.match(notebook, /hidden=\{chatHidden\|\|quizOpen\}/);
  assert.match(notebook, /aria-orientation=\{stacked\?'horizontal':'vertical'\}/);
  assert.match(theme, /@media\(max-width:579px\)\s*\{[\s\S]*?grid-template-rows:\s*minmax\(0,1fr\)\s+(?:[1-9]\d*px|var\(--[\w-]+\))\s+minmax\(min\(260px,60%\),var\(--nb-chat-height,44%\)\)/);
  assert.match(theme, /\.notebook-composer\s*\{[^}]*height:var\(--nb-composer-height\);min-height:var\(--nb-composer-height\);max-height:var\(--nb-composer-height\)/);
  const composerFocus = [...theme.matchAll(/\.notebook-composer:focus-within\s*\{([^}]+)\}/g)].at(-1)?.[1];
  assert.match(composerFocus, /box-shadow:\s*inset 0 0 0 [1-9]px var\(--nb-green\)/);
  assert.match(theme, /\.notebook-note-main-title:focus-visible\s*\{[^}]*var\(--nb-green\)/);
});

test('workbench uses the shared selector for insertion and material actions and a continuous paper surface',async()=>{
  const ui=await src('components/NotebookLesson.tsx');
  const theme=await src('components/lesson-desk.css');
  assert.match(ui,/<GameSelect className="notebook-insert-control"[^\n]*minMenuWidth=\{174\}/);
  assert.match(ui,/<GameSelect className="notebook-material-menu"/);
  for(const choice of ['file','pdf','web','gallery','media','library'])assert.ok(ui.includes('value:"'+choice+'"'),choice);
  assert.match(ui,/<ContinuousLessonEditor/);
  assert.doesNotMatch(ui,/notebook-insert-menu|notebook-narrow-switch/);
  assert.match(theme,/\.notebook-page \.continuous-lesson-block\s*\{max-width:var\(--nb-measure\)/);
  assert.match(theme,/\.notebook-note-preview\s*\{max-height:150px;overflow:hidden/);
});

test('the approved lesson chrome has a real section badge and assistant title but no decorative journal plaque', async () => {
  const ui = await src('components/NotebookLesson.tsx');
  assert.match(ui, /className="notebook-section-medallion"/);
  assert.match(ui, /className="notebook-assistant-title"[\s\S]{0,280}学习助手/);
  assert.doesNotMatch(ui, /探险手记|Expedition Journal|Field Journal/i);
  assert.match(ui, /className="notebook-chat-tabs"/);
  assert.match(ui, /aria-label=\{t\("智能体设置",\s*"Agent settings"\)\}/);
  assert.match(ui, /aria-label=\{t\("收起助手",\s*"Hide assistant"\)\}/);
});

test('lesson reply avatars use the installed agent brand registry instead of a decorative placeholder', async () => {
  const ui = await src('components/NotebookLesson.tsx');
  const domain = await src('agents/domain.ts');
  assert.match(ui, /PROVIDERS\.find\([^;]*message\.provider/);
  assert.match(ui, /const agentAssetRoot\s*=\s*import\.meta\.env\.BASE_URL\s*\+\s*"assets\/images\/"/);
  assert.match(ui, /message\.status==="pending"\?pendingProvider:undefined/);
  assert.match(ui, /<MessageIdentity\b[^>]*message=\{message\}/);
  assert.match(ui, /className="notebook-agent-mark"[\s\S]{0,500}<img[\s\S]{0,300}provider\.icon/);
  const icons = [...domain.matchAll(/\{id:'([^']+)',name:'[^']+',icon:'([^']+)'\}/g)];
  assert.ok(icons.length >= 6, 'All existing provider brand assets must remain available');
  for (const [,provider,icon] of icons) {
    assert.ok((await readFile('assets/images/'+icon)).length > 0, provider);
  }
});

test('new assistant messages preserve verified provider identity through save and recovery, while legacy replies remain valid', async () => {
  const {emptyLessonWorkspace, nextLessonWorkspace, recoverLessonWorkspace, validateLessonWorkspace} = await import('../packages/domain/lesson-workspace.mjs');
  const identity = {projectId:'proj_12345678-1234-4234-8234-123456789abc',routeId:'route_one',nodeId:'node_one'};
  const domain = await src('agents/domain.ts');
  const providers = [...domain.matchAll(/\{id:'([^']+)',name:'[^']+',icon:'[^']+'\}/g)].map(([,id])=>id);
  assert.ok(providers.length >= 6);
  const initial = emptyLessonWorkspace(identity);
  const workspace = {...initial,blocks:[{id:'b1',kind:'text',collapsed:false,records:[{id:'r1',kind:'question',title:'Why?',collapsed:false,messages:[
    {id:'legacy',role:'assistant',text:'Reply from older workspace'},
    ...providers.map((provider,index)=>({id:'m'+index,role:'assistant',text:'Reply '+index,provider,status:'pending'}))
  ]}],content:{type:'doc',content:[{type:'paragraph'}]}}]};
  const saved = nextLessonWorkspace(initial,identity,0,workspace);
  const resumed = recoverLessonWorkspace(saved,identity);
  const messages = resumed.blocks[0].records[0].messages;
  assert.equal(messages[0].provider,undefined);
  assert.deepEqual(messages.slice(1).map(message=>message.provider),providers);
  assert.ok(messages.slice(1).every(message=>message.status==='incomplete'));
  const candidate = structuredClone(workspace);
  candidate.blocks[0].records[0].messages[1].provider='unknown-provider';
  assert.throws(()=>validateLessonWorkspace(candidate,identity),/LESSON_INVALID/);
  candidate.blocks[0].records[0].messages[1].provider=providers[0];
  candidate.blocks[0].records[0].messages[1].role='user';
  assert.throws(()=>validateLessonWorkspace(candidate,identity),/LESSON_INVALID/);
});
