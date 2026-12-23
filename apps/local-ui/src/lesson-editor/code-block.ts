import type {Editor} from '@tiptap/core';
import CodeBlock from '@tiptap/extension-code-block';
import {closeHistory} from '@tiptap/pm/history';
import type {Node} from '@tiptap/pm/model';
import {NodeSelection, Selection, TextSelection} from '@tiptap/pm/state';

export type CodeView = 'code' | 'preview' | 'full';

function isMermaid(node: Node | null) {
  return node?.type.name === 'codeBlock' && /^mermaid(?:\s|$)/i.test(String(node.attrs.language).trim());
}

function hiddenDiagram(node: Node) {
  return isMermaid(node) && (node.attrs.view === 'preview' || node.attrs.collapsed);
}

/** Treat diagram previews as a single object, never join prose into hidden source. */
export function handleMermaidDelete(editor: Editor, event: KeyboardEvent, position?: number) {
  if (!editor.isEditable || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
      (event.key !== 'Backspace' && event.key !== 'Delete')) return false;
  const {selection, doc} = editor.state;
  const backward = event.key === 'Backspace';
  let pos = position;
  if (pos === undefined) {
    const {$from} = selection;
    if (selection instanceof NodeSelection) pos = selection.from;
    else if (selection instanceof TextSelection && selection.empty) {
      if (hiddenDiagram($from.parent)) pos = $from.before();
      else if ($from.parent.isTextblock && !$from.parent.type.spec.code) {
        if (backward && !$from.parentOffset) {
          const start = $from.before();
          const previous = doc.resolve(start).nodeBefore;
          if (previous) pos = start - previous.nodeSize;
        } else if (!backward && $from.parentOffset === $from.parent.content.size) pos = $from.after();
      }
    }
  }
  if (pos === undefined) return false;
  const block = doc.nodeAt(pos);
  if (!block || !isMermaid(block)) return false;
  if (event.repeat) return true;
  const tr = closeHistory(editor.state.tr).delete(pos, pos + block.nodeSize);
  const boundary = tr.doc.resolve(Math.min(pos, tr.doc.content.size));
  let caret = Selection.near(boundary, backward ? 1 : -1);
  if (hiddenDiagram(caret.$from.parent)) {
    caret = Selection.near(boundary, backward ? -1 : 1);
    if (hiddenDiagram(caret.$from.parent)) {
      tr.insert(boundary.pos, editor.schema.nodes.paragraph.create());
      caret = TextSelection.create(tr.doc, boundary.pos + 1);
    }
  }
  editor.view.dispatch(tr.setSelection(caret).scrollIntoView());
  return true;
}

/** Keep the standard codeBlock node and its Markdown shortcuts. Only source
 * and the fence language cross the Markdown boundary, never the rendered SVG. */
export const LessonCodeBlock = CodeBlock.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      title: {default: '', rendered: false, parseHTML: () => ''},
      view: {default: 'full', rendered: false, parseHTML: () => 'full'},
      wrap: {default: true, rendered: false, parseHTML: () => true},
      collapsed: {default: false, rendered: false, parseHTML: () => false},
    };
  },
  renderMarkdown(node) {
    const source = (node.content ?? []).map(child => child.text ?? '').join('');
    let length = 3;
    for (const match of source.matchAll(/`{3,}/g)) length = Math.max(length, match[0].length + 1);
    const fence = '`'.repeat(length);
    const language = String(node.attrs?.language ?? '').replace(/[`\r\n]/g, '');
    return [fence + language, source, fence].join('\n');
  },
}).configure({enableTabIndentation: true, tabSize: 2});

/** An insertion in prose splits the paragraph, while inserting again inside
 * code leaves that block intact. The caret belongs inside the new block. */
export function insertLessonCode(editor: Editor, append = false) {
  if (!editor.isEditable) return false;
  const {state} = editor;
  const {tr, doc, selection} = state;
  const block = editor.schema.nodes.codeBlock;
  if (append) tr.setSelection(TextSelection.atEnd(doc));
  else if (!selection.empty && selection.$from.parent.type !== block) return editor.commands.setCodeBlock();
  const {$from} = tr.selection;
  if ($from.parent.type === block) tr.insert($from.after(), block.create());
  else tr.replaceSelectionWith(block.create());
  let caret: number | undefined;
  tr.mapping.maps.forEach(map => map.forEach((_oldStart, _oldEnd, from, to) => {
    tr.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type === block && !node.content.size) caret = pos + 1;
    });
  }));
  if (caret === undefined) return false;
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, caret)).scrollIntoView());
  return true;
}
