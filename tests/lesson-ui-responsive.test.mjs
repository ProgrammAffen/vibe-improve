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
  assert.match(theme, /@media\(max-width:579px\)\s*\{[\s\S]*?grid-template-rows:minmax\(0,1fr\) 5px minmax\(min\(260px,60%\),var\(--nb-chat-height,44%\)\)/);
  assert.match(theme, /\.notebook-composer\s*\{[^}]*height:var\(--nb-composer-height\);min-height:var\(--nb-composer-height\);max-height:var\(--nb-composer-height\)/);
  assert.match(theme, /\.notebook-composer:focus-within\s*\{[^}]*box-shadow:inset 0 0 0 1px var\(--nb-green\)/);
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
