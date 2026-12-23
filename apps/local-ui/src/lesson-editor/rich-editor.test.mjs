import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {build} from 'esbuild';
import katex from 'katex';
import {Editor, inputRulesPlugin} from '@tiptap/core';
import {history} from '@tiptap/pm/history';
import {emptyLessonWorkspace, validateLessonWorkspace} from '../../../../packages/domain/lesson-workspace.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../../..');
const output = path.join(root, 'tmp/checks/lesson-editor-tests');
await mkdir(output, {recursive: true});
const sources = ['extensions', 'markdown', 'import-content', 'editor-json', 'canvas-document', 'formula-templates', 'code-block', 'mermaid-preview'];
await build({entryPoints: sources.map(name => path.join(directory, name + '.ts')), bundle: true, packages: 'external', platform: 'node', format: 'esm', outdir: output, logLevel: 'silent'});
const {formulaTemplates, formulaInsertion} = await import(pathToFileURL(path.join(output, 'formula-templates.js')));
const {createRichExtensions, convertMultilineBlockMath} = await import(pathToFileURL(path.join(output, 'extensions.js')));
const {markdownDocument, documentMarkdown} = await import(pathToFileURL(path.join(output, 'markdown.js')));
const {safeLink, trailingInlineMath, completeBlockMath} = await import(pathToFileURL(path.join(output, 'import-content.js')));
const {editorDocument} = await import(pathToFileURL(path.join(output, 'editor-json.js')));
const {insertLessonCode, handleMermaidDelete} = await import(pathToFileURL(path.join(output, 'code-block.js')));
const {diagramIssue, diagramCenter, diagramImageSize, diagramSvgSize, diagramZoomSteps} = await import(pathToFileURL(path.join(output, 'mermaid-preview.js')));

function headless(content) {return new Editor({element: null, extensions: createRichExtensions(), content});}
function mathNodes(node, result = []) {
  if (['inlineMath', 'blockMath'].includes(node.type)) result.push({type: node.type, latex: node.attrs.latex});
  for (const child of node.content ?? []) mathNodes(child, result);
  return result;
}
function allText(node) {return [node.text ?? '', ...(node.content ?? []).map(allText)].join('');}
function typing(editor, text) {
  const rules = editor.extensionManager.extensions.filter(extension => ['inlineMath', 'blockMath'].includes(extension.name)).flatMap(extension => extension.config.addInputRules.call({type: editor.schema.nodes[extension.name]}));
  const plugin = inputRulesPlugin({editor, rules});
  for (const character of text) {
    const {from, to} = editor.state.selection;
    const handled = plugin.props.handleTextInput.call(plugin, editor.view, from, to, character, () => {});
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(character, from, to));
  }
}

test('formula templates preview valid LaTeX and select only the replaceable argument', () => {
  for (const template of formulaTemplates) {
    const {text, start, end} = formulaInsertion(template, '', '');
    assert.doesNotThrow(() => katex.renderToString(template.symbol));
    assert.doesNotThrow(() => katex.renderToString(text));
    assert.equal(text.slice(start, end), template.slot ?? '');
    if (!template.slot) assert.equal(start, text.length);
  }
});

test('formula tools wrap selections, attach scripts to a base and use a centered multiplication dot', () => {
  const insert = (name, selected = '', before = '') =>
    formulaInsertion(formulaTemplates.find(t => t.name[1] === name), selected, before);
  const wrapped = insert('Square root', 'a+b');
  assert.equal(wrapped.text, '\\sqrt{a+b}');
  assert.equal(wrapped.start, wrapped.text.length);
  assert.equal(wrapped.end, wrapped.start);
  assert.equal(insert('Fraction', 'n+1').text, '\\frac{n+1}{b}');
  assert.equal(insert('Subscript').text, 'x_{i}');
  assert.equal(insert('Superscript', '', 'y=').text, 'x^{2}');
  assert.equal(insert('Superscript', 'n', 'c').text, '^{n}');
  const energy = 'E=m' + insert('Multiplication dot').text + 'c' + insert('Superscript', '', 'c').text;
  assert.equal(energy, 'E=m\\cdot c^{2}');
  assert.match(katex.renderToString(energy), /⋅/);
  assert.equal(mathNodes(markdownDocument('$' + energy + '$'))[0].latex, energy);
});

test('Markdown imports and exports both conventional math delimiters without losing LaTeX', () => {
  const source = 'A **bold** statement with $E=mc^2$.\n\n$$\n\\frac{1}{2} + x\n$$';
  const parsed = markdownDocument(source);
  assert.deepEqual(mathNodes(parsed), [{type: 'inlineMath', latex: 'E=mc^2'}, {type: 'blockMath', latex: '\\frac{1}{2} + x'}]);
  assert.deepEqual(mathNodes(markdownDocument(documentMarkdown(parsed))), mathNodes(parsed));
  assert.match(documentMarkdown(parsed), /\*\*bold\*\*/);
});

test('typing $…$ inserts inline math, preserves neighboring text and matches Markdown import', () => {
  const editor = headless({type: 'doc', content: [{type: 'paragraph'}]});
  typing(editor, 'Before $x^2$ after');
  assert.deepEqual(mathNodes(editor.getJSON()), mathNodes(markdownDocument('Before $x^2$ after')));
  assert.equal(editor.state.doc.textContent, 'Before  after');
  editor.destroy();
});

test('typing $$…$$ creates a display node rather than the official double-dollar inline rule', () => {
  const editor = headless({type: 'doc', content: [{type: 'paragraph'}]});
  typing(editor, '$$x^2$$');
  assert.deepEqual(mathNodes(editor.getJSON()), [{type: 'blockMath', latex: 'x^2'}]);
  assert.equal(editor.state.doc.firstChild.type.name, 'blockMath');
  editor.destroy();
});

test('escaped dollars and code context do not become math', () => {
  assert.equal(trailingInlineMath('a \\$x$'), null);
  assert.equal(trailingInlineMath('a $x\\$'), null);
  assert.equal(completeBlockMath('$$$x$$$'), null);
  const editor = headless({type: 'doc', content: [{type: 'codeBlock'}]});
  typing(editor, '$x$');
  assert.deepEqual(mathNodes(editor.getJSON()), []);
  assert.equal(editor.state.doc.textContent, '$x$');
  editor.destroy();
});

test('multiline display math replaces only its delimiters and leaves a fresh editable paragraph', () => {
  const paragraphs = ['before', '$$', '\\begin{aligned}', 'x &= 1 \\\\', 'y &= 2', '\\end{aligned}', '$$', 'after'];
  const editor = headless({type: 'doc', content: paragraphs.map(text => ({type: 'paragraph', content: [{type: 'text', text}]}))});
  const closingEnd = paragraphs.slice(0, 7).reduce((sum, text) => sum + text.length + 2, 0) - 1;
  editor.commands.setTextSelection(closingEnd);
  assert.equal(convertMultilineBlockMath(editor), true);
  assert.equal(editor.state.doc.child(0).textContent, 'before');
  assert.equal(editor.state.doc.child(1).type.name, 'blockMath');
  assert.equal(editor.state.doc.child(1).attrs.latex, paragraphs.slice(2, 6).join('\n'));
  assert.equal(editor.state.doc.child(2).type.name, 'paragraph');
  assert.equal(editor.state.doc.lastChild.textContent, 'after');
  assert.equal(editor.state.selection.$from.parent.type.name, 'paragraph');
  editor.destroy();
});

test('unsupported Markdown images and tables retain their full editable source', () => {
  const image = '![Diagram](https://example.org/image.png)';
  const table = '| one | two |\n| --- | --- |\n| alpha | beta |';
  const parsed = markdownDocument(`${image}\n\n${table}`);
  assert.match(allText(parsed), /!\[Diagram\]\(https:\/\/example\.org\/image\.png\)/);
  assert.match(allText(parsed), /alpha \| beta/);
  const editor = headless(parsed);
  assert.match(allText(editor.getJSON()), /alpha \| beta/);
  editor.destroy();
});

test('incomplete streamed Markdown and unsafe HTML are retained without a raw executable node', () => {
  const source = 'An unfinished **thought with $x and <script>alert(1)</script>';
  const parsed = markdownDocument(source);
  const editor = headless(parsed);
  assert.match(editor.state.doc.textContent, /unfinished/);
  assert.match(editor.state.doc.textContent, /<script>alert\(1\)<\/script>/);
  assert.equal(JSON.stringify(parsed).includes('"type":"script"'), false);
  editor.destroy();
});

test('links reject executable and embedded data protocols', () => {
  assert.equal(safeLink('javascript:alert(1)'), null);
  assert.equal(safeLink('data:text/html,<script>hi</script>'), null);
  assert.equal(safeLink('https://example.org/path'), 'https://example.org/path');
  assert.equal(safeLink('mailto:learner@example.org'), null);
  assert.equal(safeLink('https://user:password@example.org'), null);
  const source = '[unsafe](javascript:alert(1)) [mail](mailto:learner@example.org)';
  const parsed = markdownDocument(source);
  assert.equal(JSON.stringify(parsed).includes('"type":"link"'), false);
  assert.match(allText(parsed), /mailto:learner@example.org/);
});

test('AI Markdown can be saved directly as a note before an editor has normalized its attributes', () => {
  const identity = {projectId: 'proj_11111111-1111-4111-8111-111111111111', routeId: 'route_1', nodeId: 'node_1'};
  const workspace = emptyLessonWorkspace(identity);
  workspace.blocks.push({id: 'text_1', kind: 'text', collapsed: false, content: {type: 'doc', content: [{type: 'paragraph'}]}, records: [{id: 'note_1', kind: 'note', title: 'Saved reply', collapsed: false, messages: [], content: markdownDocument('Read the [official guide](https://example.org "Guide") and solve $x^2=4$.')}]});
  assert.doesNotThrow(() => validateLessonWorkspace(workspace, identity));
});

test('a real Tiptap formula edit emits standard JSON that the workspace can persist', () => {
  const identity = {projectId: 'proj_11111111-1111-4111-8111-111111111111', routeId: 'route_1', nodeId: 'node_1'};
  const editor = headless(markdownDocument('Inline $x$ and [a guide](https://example.org).\n\n$$y=1$$'));
  let changed;
  editor.on('update', () => {changed = editorDocument(editor);});
  let position;
  editor.state.doc.descendants((node, pos) => {if (node.type.name === 'blockMath') position = pos;});
  assert.equal(editor.commands.updateBlockMath({pos: position, latex: 'y=2'}), true);
  assert.equal(Object.getPrototypeOf(editor.getJSON().content.find(node => node.type === 'blockMath').attrs), null);
  const workspace = emptyLessonWorkspace(identity);
  workspace.blocks.push({id: 'text_1', kind: 'text', collapsed: false, content: changed, records: []});
  const saved = validateLessonWorkspace(workspace, identity);
  assert.equal(saved.blocks[0].content.content.find(node => node.type === 'blockMath').attrs.latex, 'y=2');
  assert.equal(Object.getPrototypeOf(changed.content.find(node => node.type === 'blockMath').attrs), Object.prototype);
  editor.destroy();
});

const {insertionAtText, appendToLesson, lessonBlocksMarkdown, emptyCanvasDocument, removeEmptyCanvasText} = await import(pathToFileURL(path.join(output, 'canvas-document.js')));

test('inserting code puts the caret inside it and preserves adjacent text and code', () => {
  for (const offset of [1, 3, 5]) {
    const editor = headless(markdownDocument('abcd'));
    editor.commands.setTextSelection(offset);
    assert.equal(insertLessonCode(editor), true);
    assert.equal(editor.state.selection.$from.parent.type.name, 'codeBlock');
    editor.commands.insertContent({type: 'text', text: 'X'});
    assert.equal(editor.state.doc.textContent, 'abcd'.slice(0, offset - 1) + 'X' + 'abcd'.slice(offset - 1));
    assert.equal(insertLessonCode(editor), true);
    assert.equal(editor.state.selection.$from.parent.type.name, 'codeBlock');
    assert.equal(editor.state.selection.$from.parent.content.size, 0);
    assert.equal(editor.getJSON().content.filter(node => node.type === 'codeBlock').length, 2);
    editor.destroy();
  }
  const editor = headless(markdownDocument('Keep this paragraph'));
  assert.equal(insertLessonCode(editor, true), true);
  assert.equal(editor.state.doc.lastChild.type.name, 'codeBlock');
  assert.equal(editor.state.doc.firstChild.textContent, 'Keep this paragraph');
  editor.destroy();
});

test('legacy code, whitespace indentation and all three Mermaid modes round-trip without storing previews', () => {
  const identity = {projectId: 'proj_11111111-1111-4111-8111-111111111111', routeId: 'route_1', nodeId: 'node_1'};
  const workspace = emptyLessonWorkspace(identity);
  const source = 'flowchart LR\n  A[中文] --> B[Done]';
  const markdown = ['```mermaid', source, '```'].join('\n');
  const parsed = markdownDocument(markdown);
  const block = {id: 'code', kind: 'text', collapsed: false, records: [], content: parsed};
  workspace.blocks.push(block);
  assert.doesNotThrow(() => validateLessonWorkspace(workspace, identity));
  const editor = headless(parsed);
  assert.equal(editor.state.doc.firstChild.attrs.view, 'full');
  for (const view of ['full', 'code', 'preview']) {
    const attrs = {title: '处理流程', view, wrap: false, collapsed: view === 'code'};
    assert.equal(editor.commands.updateAttributes('codeBlock', attrs), true);
    block.content = editorDocument(editor);
    const saved = validateLessonWorkspace(JSON.parse(JSON.stringify(workspace)), identity);
    assert.deepEqual(saved.blocks[0].content.content[0].attrs, {language: 'mermaid', ...attrs});
    assert.equal(lessonBlocksMarkdown(saved.blocks), markdown);
    const restored = headless(saved.blocks[0].content);
    assert.equal(restored.state.doc.firstChild.attrs.view, view);
    assert.equal(restored.state.doc.firstChild.textContent, source);
    restored.destroy();
  }
  const code = block.content.content[0];
  code.content[0].text = '  \n\t';
  assert.doesNotThrow(() => validateLessonWorkspace(workspace, identity));
  for (const [key, value] of [['view','svg'],['wrap','false'],['collapsed',1],['title','X'.repeat(121)],['svg','<svg/>']]) {
    const malformed = structuredClone(workspace);
    malformed.blocks[0].content.content[0].attrs[key] = value;
    assert.throws(() => validateLessonWorkspace(malformed, identity), /LESSON_INVALID/);
  }
  editor.destroy();
});

test('language changes keep source literal, including nested Markdown fences and math', () => {
  const source = '```python\nprint("$x$", "<b>")\n```';
  const editor = headless({type: 'doc', content: [{type:'codeBlock', content:[{type:'text', text:source}]}]});
  for (const language of ['markdown', 'c++', 'mermaid', 'python']) {
    editor.commands.updateAttributes('codeBlock', {language});
    const markdown = editor.getMarkdown();
    assert.equal(markdown, ['````' + language, source, '````'].join('\n'));
    const parsed = markdownDocument(markdown);
    assert.equal(parsed.content[0].attrs.language, language);
    assert.equal(allText(parsed), source);
    assert.equal(mathNodes(parsed).length, 0);
  }
  editor.destroy();
});

test('Mermaid zoom steps include actual size and preserve the reading position when changing scale', () => {
  assert.deepEqual(diagramZoomSteps, [25, 50, 75, 100, 125, 150, 200, 250, 300, 400]);
  assert.equal(diagramCenter(0, 320, 240), 0.5);
  assert.equal(diagramCenter(0, 320, 320), 0.5);
  const anchor = diagramCenter(520, 160, 800);
  assert.equal(anchor, 0.75);
  assert.equal(diagramCenter(anchor * 1600 - 80, 160, 1600), anchor);
});

test('Mermaid sizing uses the SVG viewBox before WebKit fits the image into its loading slot', () => {
  const size = diagramSvgSize('<svg width="380" height="974.5625" viewBox="4 4 380 974.5625"></svg>');
  assert.deepEqual(size, {width: 380, height: 974.5625});
  assert.deepEqual(diagramImageSize(size, 150), {width: 570, height: 1461.84375});
  assert.deepEqual(diagramSvgSize('<svg width="100%" style="max-width:450px" viewBox="-50,-10,450,1037">'), {width:450,height:1037});
  assert.deepEqual(diagramSvgSize('<svg height="210px" width="300">'), {width:300, height:210});
  for (const bad of ['<svg viewBox="0 0 100 0">', '<svg viewBox="0 0 200 Infinity">', '<svg width="100%"><svg viewBox="0 0 1 2">']) {
    assert.equal(diagramSvgSize(bad), undefined);
  }
});

const preview = {type:'codeBlock', attrs:{language:'mermaid', view:'preview',title:'图一'}, content:[{type:'text',text:'graph TD\nA --> B'}]};
const prose = text => ({type:'paragraph',content:[{type:'text',text}]});
test('a selected diagram, its toolbar and the edges of adjacent prose delete only that diagram', () => {
  for (const target of ['selected','controls','after','before','hidden']) {
    const editor = headless({type:'doc',content:[prose('前'),preview,prose('后')]});
    editor.registerPlugin(history());
    const {doc} = editor.state;
    const pos = doc.firstChild.nodeSize;
    if (target === 'selected') editor.commands.setNodeSelection(pos);
    if (target === 'after') editor.commands.setTextSelection(pos + doc.child(1).nodeSize + 1);
    if (target === 'before') editor.commands.setTextSelection(pos - 1);
    if (target === 'hidden') editor.commands.setTextSelection(pos + 2);
    const key = target === 'before' ? 'Delete' : 'Backspace';
    assert.equal(handleMermaidDelete(editor, {key}, target === 'controls' ? pos : undefined), true, target);
    assert.deepEqual(editor.getJSON().content,[prose('前'),prose('后')]);
    assert.equal(editor.state.selection.$from.parent.type.name,'paragraph');
    assert.equal(editor.commands.undo(),true);
    assert.ok(editor.state.doc.eq(doc));
    editor.destroy();
  }
});

test('deleting the last preview leaves an editable caret and cannot cascade into a second diagram', () => {
  for (const content of [[preview], [preview, preview]]) {
    const editor = headless({type:'doc',content});
    editor.commands.setNodeSelection(0);
    assert.ok(handleMermaidDelete(editor,{key:'Backspace'}));
    assert.equal(editor.state.selection.$from.parent.type.name,'paragraph');
    handleMermaidDelete(editor,{key:'Backspace',repeat:true});
    assert.equal(editor.getJSON().content.filter(node=>node.type==='codeBlock').length,content.length-1);
    editor.destroy();
  }
});

test('do not remove diagrams while editing visible source, prose, composition or ordinary code', () => {
  for (const view of ['code','full']) {
    const editor=headless({type:'doc',content:[{...preview,attrs:{...preview.attrs,view}},prose('后文')]});
    const {doc}=editor.state;
    for (const pos of [1, 5, doc.firstChild.nodeSize + 2]) {
      editor.commands.setTextSelection(pos);
      assert.equal(handleMermaidDelete(editor,{key:'Backspace'}),false);
    }
    editor.commands.setNodeSelection(0);
    for (const flags of [{isComposing:true},{keyCode:229},{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true}]) {
      assert.equal(handleMermaidDelete(editor,{key:'Backspace',...flags}),false);
    }
    assert.ok(editor.state.doc.eq(doc));
    editor.setEditable(false,false);
    assert.equal(handleMermaidDelete(editor,{key:'Delete'}),false);
    editor.destroy();
  }
  const editor=headless({type:'doc',content:[{...preview,attrs:{language:'python'}}]});
  assert.equal(handleMermaidDelete(editor,{key:'Backspace'},0),false);
  editor.destroy();
});

test('Mermaid uses natural dimensions until fit is requested and zoom leaves the frame dimensions intact', () => {
  assert.equal(diagramImageSize({width: 0, height: 0}, 'original'), undefined);
  for (const size of [{width: 168, height: 140}, {width: 168, height: 1200}, {width: 1728, height: 58}]) {
    const natural = {...size};
    assert.deepEqual(diagramImageSize(size, 'original'), natural);
    assert.equal(diagramImageSize(size, 'fit'), undefined);
    assert.deepEqual(diagramImageSize(size, 200), {width: natural.width * 2, height: natural.height * 2});
    assert.deepEqual(diagramImageSize(size, 100), natural);
    assert.deepEqual(size, natural);
  }
});

test('diagram preview rejects oversized or externally configured content before loading the renderer', () => {
  assert.equal(diagramIssue('flowchart LR\n A --> B'), null);
  assert.equal(diagramIssue('a'.repeat(50001)), 'size');
  for (const directive of ['%%{init: {}}%%', '---\nconfig: {}\n---', 'A@{ img: "a" }', 'A["<img src=x>"]', 'style A fill:url(x)']) {
    assert.equal(diagramIssue(directive), 'config');
  }
});

test('removing an isolated blank document segment pulls the neighboring materials up without altering them', () => {
  const empty = {id:'blank', kind:'text', collapsed:false, records:[], content:emptyCanvasDocument()};
  const first = {id:'first', kind:'link', url:'https://example.org/first', collapsed:false, records:[]};
  const second = {id:'second', kind:'link', url:'https://example.org/second', collapsed:true, records:[]};
  const editor = headless(empty.content);
  assert.equal(editor.commands.joinBackward(), false, 'ProseMirror alone cannot remove the required last paragraph');
  for (const original of [[empty, first, second], [first, empty, second], [first, second, empty]]) {
    const updated = removeEmptyCanvasText(original, empty.id);
    assert.deepEqual(updated, [first, second]);
    assert.equal(updated[0], first);
    assert.equal(updated[1], second);
    assert.equal(original.length, 3, 'the previous snapshot remains available for structural undo');
  }
  const only = [empty];
  assert.equal(removeEmptyCanvasText(only, empty.id), only, 'the last editable paragraph of an otherwise empty lesson survives');
  editor.destroy();
});

test('blank-segment removal preserves nonempty content, titled or collapsed segments, study records and all references', () => {
  const empty = {id:'blank',kind:'text',collapsed:false,records:[],content:emptyCanvasDocument()};
  const link = {id:'web',kind:'link',url:'https://example.org/',collapsed:false,records:[]};
  const record = {id:'note',kind:'note',title:'Note',messages:[],collapsed:false};
  const content = [
    {type:'doc',content:[{type:'paragraph'},{type:'paragraph'}]},
    markdownDocument('Text'),
    markdownDocument('$x^2$'),
    {type:'doc',content:[{type:'codeBlock'}]},
    {type:'doc',content:[{type:'paragraph',content:[{type:'hardBreak'}]}]},
    {type:'doc',content:[{type:'paragraph',content:[{type:'text',text:' '}]}]},
    {type:'doc',content:[{type:'heading',attrs:{level:1}}]},
  ];
  const protectedBlocks = [...content.map(content=>({...empty,content})), {...empty,title:'Heading'}, {...empty,collapsed:true}, {...empty,records:[record]}];
  for (const block of protectedBlocks) {
    const original = [block, link];
    assert.equal(removeEmptyCanvasText(original, empty.id), original);
  }
  const referenced = [empty, {...link, records:[{...record,references:[{blockId:empty.id,source:{quote:'Previously selected text'}}]}]}];
  assert.equal(removeEmptyCanvasText(referenced,empty.id), referenced);
  const original = [empty, link];
  assert.equal(removeEmptyCanvasText(original,empty.id,new Set([empty.id])), original, 'unsent quote/draft protection');
  assert.equal(removeEmptyCanvasText(original,link.id), original, 'materials cannot be removed by the text shortcut');
});

test('inserting a material splits at a captured caret, retaining formatting, stable ownership and fresh records', () => {
  const doc = markdownDocument('**before after**\n\n> More context');
  const editor = headless(doc);
  editor.commands.setTextSelection(8);
  const place = insertionAtText('text', editor);
  const record = {id: 'n', kind: 'note', title: 'A note', messages: [], collapsed: false};
  const text = {id: 'text', kind: 'text', collapsed: false, content: doc, records: [record]};
  const file = {id: 'ref', kind: 'resource', title: 'Handbook', resource: {id: 'source', version: 'one'}, collapsed: true, records: []};
  const [left, added, right] = place([text], [file]);
  assert.equal(left.id, text.id);
  assert.deepEqual(left.records, [record]);
  assert.equal(added, file);
  assert.notEqual(right.id, left.id);
  assert.deepEqual(right.records, []);
  assert.equal(allText(left.content), 'before ');
  assert.equal(allText(right.content), 'afterMore context');
  assert.equal(right.content.content[0].content[0].marks[0].type, 'bold');
  assert.match(documentMarkdown(right.content), /> More context/);
  // Updates to the source while a file dialog is open must not be overwritten.
  const newer = {...text, content: markdownDocument('Latest contents')};
  assert.deepEqual(place([newer], [file]), [newer, file]);
  assert.deepEqual(place([], [file]), [file]);
  assert.deepEqual(appendToLesson([text], [file]), [text, file]);
  assert.equal(place([text], [file])[2].id, right.id);
  editor.destroy();
});

test('canvas insertion respects start/end and exports collapsed text, math, records, and material titles', () => {
  const doc = markdownDocument('# Overview\n\n- One\n- Two');
  const editor = headless(doc);
  const blocks = [
    {id: 'one', kind: 'text', collapsed: false, content: doc, records: []},
    {id: 'math', kind: 'math', collapsed: true, latex: 'x^2', records: []},
  ];
  const link = {id:'web', kind:'link', url:'https://example.org/a', title:'Example', collapsed:true, records:[
    {id:'discussion',kind:'question',title:'Why?',source:{quote:'Some words'},messages:[{id:'answer',role:'assistant',text:'Because.'}],collapsed:true},
  ]};
  // Tiptap focus is a DOM operation; select explicit ProseMirror endpoints in headless tests.
  editor.commands.setTextSelection(1);
  assert.deepEqual(insertionAtText('one',editor)(blocks,[link]),[link,...blocks]);
  editor.commands.setTextSelection(editor.state.doc.content.size-3);
  assert.deepEqual(insertionAtText('one',editor)(blocks,[link]),[blocks[0],link,blocks[1]]);
  const markdown=lessonBlocksMarkdown([...blocks,link]);
  for(const expected of ['# Overview','Two','$$\nx^2\n$$','[Example](<https://example.org/a>)','### Why?','> Some words','Because.'])assert.ok(markdown.includes(expected),expected);
  editor.destroy();
});
