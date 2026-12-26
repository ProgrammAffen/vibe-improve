import {lessonURL} from '../../../../packages/domain/lesson-workspace.mjs';
import {documentMarkdown, markdownDocument} from '../lesson-editor/markdown';
import type {LessonRecord, LessonSource} from './types';

export type WebNote = {
  id: string;
  anchor: {url: string; quote: string; prefix: string; suffix: string};
  text: string;
};
export type WebNoteAction = 'save' | 'delete';
export type WebAnnotations = {
  records: readonly LessonRecord[];
  commit: (action: WebNoteAction, note: WebNote) => Promise<boolean>;
};

function readAnchor(raw: unknown): WebNote['anchor'] | undefined {
  if (!raw || typeof raw !== 'object') return;
  const anchor = raw as Partial<WebNote['anchor']>;
  if (typeof anchor.url !== 'string' || typeof anchor.quote !== 'string' || !anchor.quote.trim()
    || anchor.quote.length > 1000 || anchor.quote.includes('\0')
    || typeof anchor.prefix !== 'string' || anchor.prefix.length > 120 || anchor.prefix.includes('\0')
    || typeof anchor.suffix !== 'string' || anchor.suffix.length > 120 || anchor.suffix.includes('\0')) return;
  try {lessonURL(anchor.url);} catch {return;}
  return {url: anchor.url, quote: anchor.quote, prefix: anchor.prefix, suffix: anchor.suffix};
}

export function webSelectionSource(raw: unknown): LessonSource | undefined {
  const selection = readAnchor(raw);
  if (!selection) return;
  const {quote, ...web} = selection;
  return {quote, web};
}

export function readWebQuoteRequest(raw: unknown, id: string): LessonSource | undefined {
  if (!raw || typeof raw !== 'object' || !('id' in raw) || raw.id !== id ||
    !('action' in raw) || raw.action !== 'quote' || !('anchor' in raw)) return;
  return webSelectionSource(raw.anchor);
}

export function readWebSideNoteRequest(raw: unknown, id: string, notes: readonly WebNote[]):
  {action: 'createNote'; source: LessonSource} | {action: 'openNote'; recordId: string} | undefined {
  if (!raw || typeof raw !== 'object' || !('id' in raw) || raw.id !== id || !('action' in raw)) return;
  if (raw.action === 'createNote' && 'anchor' in raw) {
    const source = webSelectionSource(raw.anchor);
    if (source) return {action: 'createNote', source};
  } else if (raw.action === 'openNote' && 'recordId' in raw && typeof raw.recordId === 'string'
      && notes.some(note => note.id === raw.recordId)) {
    return {action: 'openNote', recordId: raw.recordId};
  }
}

export function readWebNoteRequest(detail: unknown, id: string): {requestId: string; action: WebNoteAction; note: WebNote} | undefined {
  if (!detail || typeof detail !== 'object' || !('id' in detail) || detail.id !== id
    || !('requestId' in detail) || typeof detail.requestId !== 'string'
    || !/^[a-f0-9-]{36}$/i.test(detail.requestId)
    || !('action' in detail) || (detail.action !== 'save' && detail.action !== 'delete')
    || !('note' in detail) || !detail.note || typeof detail.note !== 'object') return;
  const note = detail.note as Partial<WebNote>;
  const anchor = readAnchor(note.anchor);
  if (typeof note.id !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,127}$/i.test(note.id)
    || typeof note.text !== 'string' || note.text.length > 100_000 || note.text.includes('\0')
    || (detail.action === 'save' && !note.text.trim())
    || !anchor) return;
  return {
    requestId: detail.requestId,
    action: detail.action,
    note: {
      id: note.id,
      anchor,
      text: note.text,
    },
  };
}

export function webNotes(records: readonly LessonRecord[], anchorsOnly = false): WebNote[] {
  return records.flatMap(record => {
    const source = record.source;
    if (record.kind !== 'note' || !source?.web) return [];
    // Only the legacy native editor needs a copy of the note body.
    const text = !anchorsOnly && record.content ? documentMarkdown(record.content) : '';
    if (text.length > 100_000) return [];
    return [{id: record.id, anchor: {...source.web, quote: source.quote}, text}];
  });
}

export function webNoteRecord(note: WebNote, title: string, existing?: LessonRecord): LessonRecord {
  const {quote, ...web} = note.anchor;
  return {
    ...(existing ?? {id: note.id, kind: 'note', title, collapsed: true, messages: []}),
    source: existing?.source ?? {quote, web},
    content: existing?.content && documentMarkdown(existing.content) === note.text
      ? existing.content : markdownDocument(note.text),
  };
}
