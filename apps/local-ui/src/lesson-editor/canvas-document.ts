import type {Editor, JSONContent} from '@tiptap/core';
import {TextSelection} from '@tiptap/pm/state';
import type {LessonBlock, LessonSource} from '../lesson/types';
import type {Language} from '../i18n';
import {documentMarkdown} from './markdown';

export type LessonCanvasInsertion = (current: LessonBlock[], added: LessonBlock[]) => LessonBlock[];
export const emptyCanvasDocument = (): JSONContent => ({type: 'doc', content: [{type: 'paragraph'}]});
export const newCanvasText = (content = emptyCanvasDocument()): LessonBlock => ({
  id: crypto.randomUUID(), kind: 'text', collapsed: false, records: [], content,
});

export const appendToLesson: LessonCanvasInsertion = (current, added) =>
  added.length ? [...current, ...added] : current;

/** Backspace may remove the last blank paragraph's outer segment, but must
 * never discard a note, question, reference, heading or non-text content. */
export function removeEmptyCanvasText(blocks: LessonBlock[], id: string, protectedIds: ReadonlySet<string> = new Set()): LessonBlock[] {
  const block = blocks.find(item => item.id === id);
  if (!block || blocks.length <= 1 || block.kind !== 'text' || block.collapsed || block.title || block.records.length || protectedIds.has(id)) return blocks;
  const doc = block.content ?? emptyCanvasDocument();
  const paragraph = doc.content?.[0];
  if (doc.type !== 'doc' || doc.content?.length !== 1 || paragraph?.type !== 'paragraph' || paragraph.content?.length) return blocks;
  if (blocks.some(item => item.records.some(record => record.references?.some(reference => reference.blockId === id)))) return blocks;
  return blocks.filter(item => item.id !== id);
}

/** Remember a document position while a file picker or resource dialog has focus. */
export function insertionAtText(id: string, editor: Editor): LessonCanvasInsertion {
  const {doc, selection, schema} = editor.state;
  const position = selection.to;
  const start = TextSelection.atStart(doc).from;
  const end = TextSelection.atEnd(doc).to;
  const tailId = crypto.randomUUID();
  return (current, added) => {
    if (!added.length) return current;
    const index = current.findIndex(block => block.id === id);
    if (index < 0) return appendToLesson(current, added);
    const original = current[index];
    const before = current.slice(0, index);
    const after = current.slice(index + 1);
    // A delayed file dialog must never overwrite prose or records edited meanwhile.
    if (original.kind !== 'text' || !schema.nodeFromJSON(original.content ?? emptyCanvasDocument()).eq(doc))
      return [...before, original, ...added, ...after];
    if (position <= start) return [...before, ...added, original, ...after];
    if (position >= end) return [...before, original, ...added, ...after];
    const left = doc.cut(0, position), right = doc.cut(position);
    // Open list/blockquote slices can begin in a nested list. Rebuild missing
    // required wrapper children through the original schema before persisting.
    function fit(node: typeof doc): typeof doc {
      if (node.isLeaf) return node;
      const children: typeof doc[] = [];
      node.forEach(child => children.push(fit(child)));
      return node.type.createAndFill(node.attrs, children, node.marks) ?? node;
    }
    const content = (node: typeof doc): JSONContent => JSON.parse(JSON.stringify(fit(node).toJSON()));
    const tail: LessonBlock = {id: tailId, kind: 'text', collapsed: false, records: [], content: content(right)};
    return [...before, {...original, content: content(left)}, ...added, tail, ...after];
  };
}

function timeLabel(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function sourceExcerpt(source: LessonSource | undefined, language: Language) {
  if (!source) return '';
  const location: string[] = [];
  if (source.page) location.push(language === 'en' ? 'p. ' + source.page : '第 ' + source.page + ' 页');
  if (source.startMs !== undefined) location.push(timeLabel(source.startMs) + (source.endMs === undefined ? '' : '–' + timeLabel(source.endMs)));
  if (source.web) location.push('<' + source.web.url.replace(/>/g, '%3E') + '>');
  return [...location, source.quote].filter(Boolean).join('\n').split(/\r?\n/).filter(Boolean).map(line => '> ' + line).join('\n');
}

/** Human-readable Markdown in workspace order, including folded materials and study records. */
export function lessonBlocksMarkdown(blocks: LessonBlock[], language: Language = 'zh-CN'): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.kind === 'text') {
      if (block.title) parts.push('## ' + block.title);
      if (block.content) parts.push(documentMarkdown(block.content));
    } else if (block.kind === 'math') {
      parts.push('$$\n' + (block.latex ?? '') + '\n$$');
    } else {
      const title = block.title || block.url || block.resource?.id || '';
      parts.push(block.url ? '[' + title.replace(/[\\\[\]]/g, '\\$&') + '](<' + block.url.replace(/>/g, '%3E') + '>)' : title);
    }
    for (const record of block.records) {
      if (record.title) parts.push('### ' + record.title);
      parts.push(sourceExcerpt(record.source, language));
      for (const reference of record.references ?? []) parts.push(sourceExcerpt(reference.source, language));
      if (record.content) parts.push(documentMarkdown(record.content));
      for (const message of record.messages) {
        if (!message.text) continue;
        const author = message.role === 'assistant' ? 'AI' : language === 'en' ? 'You' : '我';
        parts.push('**' + author + '**\n\n' + message.text);
      }
    }
  }
  return parts.filter(Boolean).join('\n\n');
}
