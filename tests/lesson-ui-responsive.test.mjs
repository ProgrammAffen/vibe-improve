import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const src = file => readFile('apps/local-ui/src/' + file, 'utf8');

test('game buttons keep their ink contrast while hover darkens plates only slightly', async () => {
  const buttons = await src('buttons.css');
  const theme = await src('components/lesson-desk.css');
  const dialogs = await src('dialogs.css');
  assert.match(buttons, /\.game-button\.game-button\{[^}]+--button-engaged-ink:var\(--button-ink-light\)/);
  const routes = await src('components/routes.css');
  const menu = await src('components/route-editor.css');
  assert.match(menu, /\.route-editor-menu>button:not\(:disabled\):is\(:hover,:focus-visible,\.is-open\)\{background:var\(--button-warm-hover\)/);
  const secondary = buttons.match(/\.game-button\.game-button--secondary\{([^}]+)\}/)[1];
  assert.match(secondary, /--button-engaged-ink:var\(--button-ink-dark\)/);
  assert.match(secondary, /--button-art-hover:var\(--button-light-hover\)/);
  assert.doesNotMatch(buttons, /--secondary[^{}]*\.game-button-icon\s*\{[^}]*invert/);
  assert.match(routes, /\.route-stone[^{}]*:hover[^{}]*\.route-stone-art\{filter:var\(--button-light-hover\)/);
  for (const plate of ['art', 'light']) {
    const brightness = state => Number(buttons.match(new RegExp('--button-' + plate + '-' + state + ':brightness\\(([.\\d]+)\\)'))[1]);
    const hover = brightness('hover'), pressed = brightness('pressed');
    assert.ok(hover >= .9 && hover < 1, plate + ' stays close to its resting color');
    assert.ok(pressed >= .8 && pressed < hover, plate + ' has a distinct press state');
  }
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
  assert.match(toolbar, /if \(action && !unavailable\(action\)\) action\.run\(\)/);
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
  const composer = [...theme.matchAll(/\.notebook-composer(?::focus-within)?\s*\{([^}]+)\}/g)].map(rule => rule[1]).join('\n');
  assert.match(composer, /border:var\(--nb-input-border\) solid var\(--nb-rim\)/);
  assert.doesNotMatch(composer, /box-shadow:|outline:|--nb-rim-gradient|--nb-facet-bevel/);
  assert.match(theme, /\.notebook-composer:focus-within\s*\{\s*border-color:var\(--nb-green\);?\s*\}/);
  assert.match(theme, /\.notebook-note-main-title:focus-visible\s*\{[^}]*var\(--nb-green\)/);
});

test('chat tabs, messages and composer share the assistant edges independently of the log scrollbar', async () => {
  const css = await src('components/lesson-desk.css');
  assert.match(css, /\.notebook-chat\s*\{[^}]*container:workbench-assistant \/ inline-size/);
  for (const selector of ['notebook-chat-tabs', 'notebook-composer'])
    assert.match(css, new RegExp('\\.'+selector+'\\s*\\{[^}]*margin:[^;]*var\\(--nb-chat-gutter\\)'));
  assert.match(css, /\.notebook-chat-scroll\[role="log"\]\s*\{[^}]*padding-inline:var\(--nb-chat-gutter\) 0/);
  assert.match(css, /\.notebook-chat-content\s*\{[^}]*inline-size:calc\(100cqi - 2 \* var\(--nb-chat-gutter\)\)/);
  assert.doesNotMatch(css, /\.notebook-chat-message(?:\.is-(?:assistant|user))?\s*\{[^}]*(?:padding|margin)-inline-start:/);
  assert.match(css, /\.notebook-chat-message\s*\{[^}]*padding:[^;]*var\(--nb-chat-inset\)/);
  assert.match(css, /\.notebook-composer\s*\{[^}]*padding:[^;]*var\(--nb-chat-inset\)/);
});

test('workbench uses the shared selector for insertion and material actions and a continuous paper surface',async()=>{
  const ui=await src('components/NotebookLesson.tsx');
  const theme=await src('components/lesson-desk.css');
  assert.match(ui,/<GameSelect className="notebook-insert-control"[^\n]*minMenuWidth=\{174\}/);
  assert.match(ui,/<GameSelect className="notebook-material-menu"/);
  const selection=ui.match(/<GameSelect className="notebook-insert-control"[\s\S]*?onChange=\{beginInsert\}\/>/)?.[0] ?? '';
  assert.deepEqual([...selection.matchAll(/value:"([a-z]+)"/g)].map(match=>match[1]),['image','gallery','file','web','formula','code']);
  assert.match(ui,/kind==='code'\)\{canvas.current\?\.insertCodeBlock\(\)/);
  for (const title of ['图片','多幅图片','本地文件','链接','公式'])assert.ok(selection.includes('t("'+title+'"'),title);
  assert.match(ui,/onClick=\{manageMaterials\}><FolderOpen/);
  assert.match(ui,/onChooseLibrary=\{\(\) => setPickerOpen\(true\)\}/);
  assert.match(ui,/kind==='image'\)void chooseMaterials\('singleImage'\)/);
  assert.match(ui,/kind==='gallery'\)void chooseMaterials\('image'\)/);
  assert.match(ui,/kind==='formula'\)\{canvas.current\?\.openFormula\(\)/);
  assert.match(ui,/kind==='file'\)void chooseMaterials\(\)/);
  assert.match(ui,/<ContinuousLessonEditor/);
  assert.doesNotMatch(ui,/notebook-insert-menu|notebook-narrow-switch/);
  assert.match(theme,/\.notebook-page \.continuous-lesson-block\s*\{max-width:var\(--nb-measure\)/);
  assert.match(theme,/\.notebook-note-preview\s*\{max-height:150px;overflow:hidden/);
});

test('folding a material hides only its preview and keeps the header and footer controls in place', async () => {
  const ui = await src('components/NotebookLesson.tsx');
  const theme = await src('components/lesson-desk.css');
  const card = ui.match(/<article className=\{`notebook-cell [\s\S]*?<\/article>/)?.[0] ?? '';
  const header = card.match(/<div className="notebook-cell-header">[\s\S]*?(?=\{\(!block\.collapsed\|\|expanded\))/)?.[0] ?? '';
  const footer = card.match(/<footer className="notebook-cell-footer">([\s\S]*?)<\/footer>/)?.[1] ?? '';

  assert.match(header, /<div className="notebook-cell-actions">[\s\S]*?className="notebook-reader-action"[\s\S]*?className="notebook-material-menu"[\s\S]*?className="notebook-cell-fold"/);
  const reading = header.match(/className="notebook-reader-action"[\s\S]*?<\/button>/)?.[0] ?? '';
  assert.match(reading, />\{expanded\?<ArrowLeft\/>:<Maximize2\/>\}<\/button>$/,
    'the reading button must not insert a label only in the folded state');
  assert.doesNotMatch(header, /askAbout\(|addNote\(/);
  assert.match(footer, /^\s*<button onClick=\{\(\)=>askAbout\(/);
  assert.match(footer, /<button onClick=\{\(\)=>addNote\(/);
  assert.match(card, /\{\(!block\.collapsed\|\|expanded\)&&<div className="notebook-cell-content">/);
  assert.doesNotMatch(ui + theme, /data-compact-row/,
    'no special one-row layout may shift the footer buttons into the folded card header');
  assert.match(theme, /\.notebook-cell-actions\s*\{[^}]*display:flex;[^}]*flex:none/);
  assert.match(theme, /\.notebook-cell-actions > button,\.notebook-page \.notebook-material-menu \.game-select-trigger\s*\{[^}]*width:30px;[^}]*min-width:30px/);
  assert.match(theme, /\.notebook-cell-footer\s*\{[^}]*display:flex;[^}]*border-top:1px solid var\(--nb-edge\)/);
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

test('both agent triggers open one floating panel next to the initiating button', async () => {
  const ui = await src('components/NotebookLesson.tsx');
  const settings = await src('components/LessonAgentSettings.tsx');
  const css = await src('components/lesson-desk.css');
  assert.match(ui, /settingsTrigger\("header"\)/);
  assert.match(ui, /notebook-composer-model[^>]*settingsTrigger\("composer"\)/);
  assert.match(ui, /"aria-controls": expanded \? settingsId/);
  assert.equal(ui.match(/<LessonAgentSettings\b/g)?.length, 1);
  assert.match(settings, /role="dialog"/);
  assert.match(settings, /button\.getBoundingClientRect\(\)/);
  assert.match(settings, /new ResizeObserver/);
  assert.match(settings, /<PlanningAgentControl/);
  assert.match(settings, /<PlanningModelControls/);
  assert.match(css, /\.notebook-agent-settings\s*\{[^}]*position:absolute/);
});

test('learning goals live in a title-side disclosure, not inside the editable document', async () => {
  const ui = await src('components/NotebookLesson.tsx');
  const css = await src('components/lesson-desk.css');
  const header = ui.match(/<header className="notebook-header">([\s\S]*?)<\/header>/)?.[1] ?? '';
  assert.match(header, /<h1[^>]*>\{node\.title\}<\/h1>\s*<GameButton[^>]*notebook-goals-button[\s\S]*?aria-haspopup="dialog"[\s\S]*?setGoalsOpen\(true\)/);
  assert.doesNotMatch(header, /estimatedMinutes|node\.requirement|notebook-lesson-meta/);
  const documentPanel = ui.match(/<section className="notebook-paper"[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.match(documentPanel, /<ContinuousLessonEditor/);
  assert.doesNotMatch(documentPanel, /notebook-goals|goalsOpen/);
  const dialog = ui.match(/\{goalsOpen&&<Modal[^>]*notebook-goals-dialog[\s\S]*?<\/Modal>\}/)?.[0] ?? '';
  assert.match(dialog, /focusHeading[\s\S]*?setGoalsOpen\(false\)/);
  for (const field of ['node.estimatedMinutes', 'node.requirement', 'node.objectives', 'node.activities', 'node.review']) assert.ok(dialog.includes(field), field);
  assert.match(ui, /\[goalsOpen,setGoalsOpen\]=useState\(false\)/);
  assert.match(css, /notebook-goals-button[\s\S]*?flex:none/);
  assert.match(css, /continuous-lesson-editor:first-child\s*\{padding-block-start:var\(--nb-document-top\)\}/);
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

test('editable paper uses compact line height, paragraph and list spacing and responsive gutters', async () => {
  const theme = await src('components/lesson-desk.css');
  const editor = await src('lesson-editor/RichEditor.tsx');
  assert.match(editor, /className=\{`lesson-rich-editor /);
  assert.match(theme, /\.notebook-page \.lesson-rich-editor\.continuous-prose,\.notebook-page \.notebook-note-desk \.lesson-rich-editor\s*\{line-height:1\.5\}/);
  assert.match(theme, /\.lesson-rich-content p\s*\{margin-block:\.35em\}/);
  assert.match(theme, /\.lesson-rich-content li > p\s*\{margin-block:\.05em\}/);
  assert.match(theme, /--nb-gutter:clamp\(14px,2\.1vw,32px\)/);
  assert.match(theme, /@media\(max-width:980px\)\{[^\n]*--nb-gutter:16px/);
  assert.match(theme, /--nb-gutter:10px/);
});

test('lesson titles, buttons and tabs share the app font across languages', async () => {
  const app = await src('styles.css');
  const theme = await src('components/lesson-desk.css');
  const formula = await src('lesson-editor/formula-dialog.css');
  assert.match(app, /@font-face\{font-family:VibeHeiti;src:url\('\/assets\/fonts\/SourceHanSansCN-Bold\.otf'\)/);
  assert.match(app, /:root\{[^}]*--app-ui-font:VibeHeiti,[^}]*font-family:var\(--app-ui-font\)/);
  for (const selector of ['.notebook-heading h1', '.notebook-chat-heading .notebook-assistant-title',
    '.notebook-chat-tabs>button', '.notebook-heading .notebook-section-medallion', '.notebook-goals-dialog h2']) {
    assert.ok(theme.split('}').some(rule => rule.includes(selector) && rule.includes('var(--app-ui-font)')), selector);
  }
  assert.match(theme, /\.notebook-page :is\(button,[^}]*\.notebook-header[^}]*font-family:var\(--app-ui-font\)/);
  assert.match(formula, /\.lesson-formula h2\s*\{[^}]*var\(--app-ui-font\)/);
  assert.doesNotMatch(theme + formula, /--nb-display-font|Songti SC|STSong/);
});

test('compact lesson headers reserve room for the lesson title and keep its full text available', async () => {
  const theme = await src('components/lesson-desk.css');
  const ui = await src('components/NotebookLesson.tsx');
  assert.match(ui, /<h1 title=\{node\.title\}>\{node\.title\}<\/h1>/);
  assert.match(theme, /\.notebook-heading h1\s*\{[^}]*text-overflow:ellipsis/);
  assert.match(theme, /@media\(max-width:980px\)\s*\{\s*\.notebook-chapter-path\s*\{display:none/);
  assert.match(theme, /@media\(max-width:480px\)\s*\{[\s\S]*?\.notebook-save-state > span\s*\{[^}]*clip-path:inset\(50%\)/);
  assert.match(theme, /@container workbench-assistant [^{]+\{\s*\.notebook-chat-heading \.notebook-assistant-title\s*\{[^}]*cqi/);
});

test('the learning document uses locally bundled Sarasa UI SC only for prose', async () => {
  const theme = await src('components/lesson-desk.css');
  const rich = await src('lesson-editor/rich-editor.css');
  const prepare = await readFile('scripts/prepare-assets.mjs','utf8');
  const manifest = JSON.parse(await readFile('assets/manifest.json','utf8'));
  for (const [filename, weight, style] of [
    ['Regular', 400, 'normal'],
    ['Bold', 700, 'normal'],
    ['Italic', 400, 'italic'],
    ['BoldItalic', 700, 'italic'],
  ]) {
    const name = `SarasaUiSC-${filename}.ttf`;
    assert.ok(theme.includes(`src:url('/assets/fonts/${name}') format('truetype');font-weight:${weight};font-style:${style}`), name);
    assert.ok(prepare.includes(`'fonts/${name}'`), name);
    const asset = manifest.assets.find(asset => asset.path === `assets/fonts/${name}`);
    assert.ok(asset, name);
    assert.match(asset.license, /OFL/i);
    assert.equal(asset.licenseFile,'assets/licenses/SarasaGothic-OFL.txt');
    assert.ok((await readFile(asset.path)).length > 0, name);
  }
  assert.ok(prepare.includes("'licenses/SarasaGothic-OFL.txt'"));
  assert.match(await readFile('assets/licenses/SarasaGothic-OFL.txt','utf8'), /SIL OPEN FONT LICENSE/i);
  const usages = theme.split('\n').filter(line => line.includes('font-family:"VibeEditorSarasa"') && !line.startsWith('@font-face'));
  assert.deepEqual(usages,['.notebook-page .continuous-prose .lesson-rich-content {font-family:"VibeEditorSarasa",var(--nb-font)}']);
  assert.match(theme, /\.notebook-page \.continuous-prose \.lesson-rich-content h1,\s*\.notebook-page \.continuous-prose \.lesson-rich-content h2,\s*\.notebook-page \.continuous-prose \.lesson-rich-content h3\s*\{\s*font-family:inherit;font-weight:700/);
  assert.match(rich, /\.lesson-rich-content code\s*\{[^}]*ui-monospace/);
});

test('both formula entries use the caret or append to a material-only document only after confirmation', async () => {
  const canvas = await src('lesson-editor/ContinuousLessonEditor.tsx');
  const rich = await src('lesson-editor/RichEditor.tsx');
  const ui = await src('components/NotebookLesson.tsx');
  const toolbar = await src('lesson-editor/RichEditorToolbar.tsx');
  assert.match(ui, /onInsertFormula=\{!paperNote && !blocked \? \(\) => beginInsert\('formula'\)/);
  assert.match(toolbar, /id: 'formula'.*run: onInsertFormula/);
  const opening = canvas.slice(canvas.indexOf('openFormula() {'), canvas.indexOf('function appendFormula'));
  assert.match(opening,/openMathEditor\(previous\);[\s\S]*?TextSelection\.atEnd\(editor\.state\.doc\)[\s\S]*?openMathEditor\(editor\);[\s\S]*?setAppendingFormula\(true\)/);
  assert.doesNotMatch(opening, /onChangeBlocks\(|newCanvasText\(/);
  assert.match(canvas, /onClose=\{\(\) => setAppendingFormula\(false\)\} onSave=\{appendFormula\}/);
  assert.match(canvas,/function appendFormula[\s\S]*?pendingFocus\.current = added\.id;[\s\S]*?onChangeBlocks\(current => \[\.\.\.current, added\]\)/);
  assert.match(rich,/surface\.addEventListener\(MATH_EDITOR_EVENT, editMath\);[\s\S]*?callbacks\.current\.onReady\?\.\(editor\);/);
});

test('Mermaid frames use unscaled drawing dimensions with bounded height and independent overflow', async () => {
  const css = await src('lesson-editor/lesson-code.css');
  const diagram = await src('lesson-editor/DiagramZoom.tsx');
  const view = await src('lesson-editor/CodeBlockView.tsx');
  assert.match(view, /<DiagramZoom [^>]*size=\{result\.size\}/);
  assert.match(diagram, /const size = drawingSize \?\? fallback/);
  assert.match(diagram, /className="lesson-diagram-size" style=\{size\}/);
  assert.match(diagram, /style=\{diagramImageSize\(size, scale\)\}/);
  assert.match(css, /--diagram-limit:\s*min\(65vh,\s*640px\)/);
  assert.match(css, /\.lesson-code-diagram\s*\{[^}]*max-height:var\(--diagram-limit\)/);
  assert.match(css, /\.lesson-diagram-viewport\s*\{[^}]*position:absolute[^}]*overflow:auto/);
  assert.match(css, /\.lesson-code-body:has\(\.lesson-diagram-size\) \.lesson-code-source\s*\{[^}]*contain:size/);
  assert.match(css, /\.lesson-code-diagram:has\(\.lesson-diagram-size\)\s*\{[^}]*max-width:clamp\([^)]*60cqi\)/);
});

test('the formula dialog exposes both layouts, live preview and recovery for an unfinished formula', async () => {
  const ui = await src('lesson-editor/FormulaDialog.tsx');
  assert.match(ui, /role="radiogroup"/);
  assert.match(ui, /data-modal-autofocus="true"/);
  assert.match(ui, /displayMode: display, throwOnError: true, trust: false/);
  assert.match(ui, /aria-invalid=\{html === null\}/);
  assert.match(ui, /!event\.nativeEvent\.isComposing.*event\.nativeEvent\.keyCode !== 229.*event\.key === 'Enter'/);
  assert.match(ui, /disabled=\{empty\}/);
  assert.match(ui, /保留源码/);
});

test('a mixed lesson import reports the unsupported filenames and inserts accepted resources', async () => {
  const ui = await src('components/NotebookLesson.tsx');
  const dialog = await src('components/ResourceDialog.tsx');
  const service = await src('resources/service.ts');
  assert.match(service,/unsupportedFiles\?: string\[\]/);
  assert.match(service,/export type LessonFileKind = [^;]*'singleImage'/);
  assert.match(ui,/resourceFeedback\(report:ResourceImport\)[\s\S]*?report\.unsupportedFiles\?\.length\)[\s\S]*?reportMessage\(report,language,true\)/);
  assert.match(ui,/const items=await refreshSelection\(report,before\);[\s\S]*?placeMaterials\(items,insert,kind==='image'/);
  assert.match(dialog,/不支持以下文件格式，未导入：/);
  assert.match(dialog,/Unsupported files \(not imported\):/);
});
