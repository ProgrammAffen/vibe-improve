import {
  forwardRef, useImperativeHandle, useRef,
  type KeyboardEvent, type PointerEvent, type ReactNode,
} from 'react';
import type {Editor} from '@tiptap/core';
import {TextSelection} from '@tiptap/pm/state';
import type {Language} from '../i18n';
import type {LessonBlock} from '../lesson/types';
import RichEditor from './RichEditor';
import {appendToLesson, emptyCanvasDocument, insertionAtText, newCanvasText, type LessonCanvasInsertion} from './canvas-document';
import './continuous-editor.css';

export type ContinuousLessonEditorHandle = {captureInsertion: () => LessonCanvasInsertion};
export type ContinuousLessonEditorProps = {
  blocks: LessonBlock[];
  language: Language;
  readOnly?: boolean;
  focusBlockId?: string | null;
  onChangeBlocks: (change: (current: LessonBlock[]) => LessonBlock[]) => void;
  onActiveEditor?: (blockId: string, editor: Editor | null) => void;
  onQuote?: (blockId: string, quote: string) => void;
  renderBlock: (block: LessonBlock, index: number) => ReactNode;
  renderTextRecords?: (block: LessonBlock, index: number) => ReactNode;
};

type Edge = 'start' | 'end';
const emptyDocument = emptyCanvasDocument();

/** Each persisted text segment retains its own editor and stable record owner. */
const ContinuousLessonEditor = forwardRef<ContinuousLessonEditorHandle, ContinuousLessonEditorProps>(
  function ContinuousLessonEditor({blocks, language, readOnly, focusBlockId, onChangeBlocks,
    onActiveEditor, onQuote, renderBlock, renderTextRecords}, ref) {
    const paper = useRef<HTMLDivElement>(null);
    const editors = useRef(new Map<string, Editor>());
    const active = useRef<string | null>(null);
    const initialEditor = useRef<string | null>(null);
    const pendingFocus = useRef<string | null>(null);
    const pressed = useRef<{x: number; y: number} | null>(null);
    const t = (zh: string, en: string) => language === 'en' ? en : zh;

    useImperativeHandle(ref, () => ({
      captureInsertion() {
        const id = active.current;
        const editor = id ? editors.current.get(id) : undefined;
        return id && editor && !editor.isDestroyed ? insertionAtText(id, editor) : appendToLesson;
      },
    }), []);

    function ready(id: string, editor: Editor | null) {
      if (!editor) {
        editors.current.delete(id);
        if (active.current === id) {active.current = null; onActiveEditor?.(id, null);}
        if (initialEditor.current === id) {initialEditor.current=null;onActiveEditor?.(id,null);}
        return;
      }
      editors.current.set(id, editor);
      if (pendingFocus.current === id) {
        pendingFocus.current = null;
        editor.commands.focus('start');
      } else if(!active.current&&!initialEditor.current&&!focusBlockId&&!readOnly) {
        // Make formatting discoverable on first open without moving the caret
        // or changing a no-selection material import from append to insert.
        initialEditor.current=id;
        onActiveEditor?.(id,editor);
      }
    }
    function focusEdge(editor: Editor, edge: Edge, newLine: boolean) {
      let selection = edge === 'end' ? TextSelection.atEnd(editor.state.doc) : TextSelection.atStart(editor.state.doc);
      const tr = editor.state.tr;
      if (newLine && (selection.$from.parent.type.name !== 'paragraph' || selection.$from.parent.content.size !== 0)) {
        tr.insert(edge === 'end' ? tr.doc.content.size : 0, editor.schema.nodes.paragraph.create());
        selection = edge === 'end' ? TextSelection.atEnd(tr.doc) : TextSelection.atStart(tr.doc);
      }
      editor.view.dispatch(tr.setSelection(selection).scrollIntoView());
      editor.view.focus();
    }
    function boundary(index: number) {
      const after = blocks[index], before = blocks[index - 1];
      // Prefer an adjacent existing paragraph. Repeated clicks on the same space
      // then keep the same caret instead of creating a series of empty blocks.
      const left = before && editors.current.get(before.id), right = after && editors.current.get(after.id);
      if (left) {focusEdge(left, 'end', true); return;}
      if (right) {focusEdge(right, 'start', true); return;}
      const added = newCanvasText();
      pendingFocus.current = added.id;
      onChangeBlocks(current => {
        const at = after ? current.findIndex(block => block.id === after.id) : current.length;
        const insert = at < 0 ? current.length : at;
        return [...current.slice(0, insert), added, ...current.slice(insert)];
      });
    }
    function visitPaper(x: number, y: number) {
      const units = paper.current?.querySelectorAll<HTMLElement>(':scope > [data-lesson-block-id]:not([hidden])');
      if (!units) return;
      for (const unit of units) {
        const id = unit.dataset.lessonBlockId!;
        const index = blocks.findIndex(block => block.id === id);
        const rect = unit.getBoundingClientRect();
        if (y < rect.top) {boundary(index); return;}
        if (y > rect.bottom) continue;
        const editor = editors.current.get(id);
        if (editor) {
          const surface = editor.view.dom.getBoundingClientRect();
          if (y >= surface.top && y <= surface.bottom) {
            const hit = editor.view.posAtCoords({left: Math.max(surface.left + 1, Math.min(x, surface.right - 1)), top: y});
            if (hit) {
              editor.commands.setTextSelection(hit.pos);
              editor.view.focus();
              return;
            }
          }
        }
        boundary(y < (rect.top + rect.bottom) / 2 ? index : index + 1);
        return;
      }
      boundary(blocks.length);
    }
    function eligibleSurface(event: PointerEvent<HTMLDivElement>) {
      if (readOnly || focusBlockId || event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return false;
      return !event.target.closest('.lesson-rich-editor,[data-canvas-widget],button,a,input,textarea,[contenteditable=true]');
    }
    function keyAtBoundary(event: KeyboardEvent<HTMLDivElement>) {
      if (readOnly || focusBlockId || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey ||
        event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
      const id = active.current, editor = id ? editors.current.get(id) : undefined;
      if (!editor || !editor.view.dom.contains(event.target as Node) || !editor.state.selection.empty) return;
      const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
      const {doc, selection} = editor.state;
      const edge = forward ? TextSelection.atEnd(doc) : TextSelection.atStart(doc);
      const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      const atEdge = vertical ? selection.$from.sameParent(edge.$from) && editor.view.endOfTextblock(forward ? 'down' : 'up') : selection.from === edge.from;
      if (!atEdge) return;
      const unit = (event.target as Element).closest<HTMLElement>('[data-lesson-block-id]');
      const neighbor = forward ? unit?.nextElementSibling : unit?.previousElementSibling;
      if (!(neighbor instanceof HTMLElement)) return;
      const next = editors.current.get(neighbor.dataset.lessonBlockId ?? '');
      if (next) {
        focusEdge(next, forward ? 'start' : 'end', false);
      } else {
        const control = neighbor.querySelector<HTMLElement>('button:not(:disabled),a[href],video[controls],audio[controls]');
        if (!control) return;
        control.focus();
      }
      event.preventDefault();
      event.stopPropagation();
    }

    return <div ref={paper} className="continuous-lesson-editor" data-focus-block={focusBlockId || undefined}
      onKeyDownCapture={keyAtBoundary}
      onPointerDownCapture={event => {pressed.current = eligibleSurface(event) ? {x: event.clientX, y: event.clientY} : null;}}
      onPointerCancel={() => {pressed.current = null;}}
      onClick={event => {
        const point = pressed.current;
        pressed.current = null;
        if (!point || readOnly || focusBlockId || Math.hypot(point.x-event.clientX, point.y-event.clientY)>4) return;
        visitPaper(event.clientX,event.clientY);
      }}>
      {blocks.map((block,index) => {
        let body: ReactNode;
        if (block.kind === 'text') {
          body = <>
            {(block.title || block.collapsed) && <button type="button" className="continuous-text-heading" aria-expanded={!block.collapsed}
              onClick={() => onChangeBlocks(current => current.map(item => item.id === block.id ? {...item,collapsed:!item.collapsed} : item))}>
              {block.title || t('正文','Text')}<span aria-hidden="true">{block.collapsed ? '▸' : '▾'}</span>
            </button>}
            {!block.collapsed && <RichEditor value={block.content ?? emptyDocument} language={language} readOnly={readOnly}
              label={block.title || t('学习正文','Lesson text')} className="continuous-prose"
              onReady={editor => ready(block.id,editor)}
              onFocus={editor => {active.current = block.id; onActiveEditor?.(block.id,editor);}}
              onChange={content => onChangeBlocks(current => current.map(item => item.id === block.id ? {...item,content} : item))}
              onQuote={onQuote && (text => onQuote(block.id,text))}/>}
            {renderTextRecords && <div data-canvas-widget="" className="continuous-text-records">{renderTextRecords(block,index)}</div>}
          </>;
        } else {
          const rendered = renderBlock(block,index);
          if (rendered == null || rendered === false) return null;
          body = <div data-canvas-widget="">{rendered}</div>;
        }
        return <div key={block.id} className={'continuous-lesson-block continuous-lesson-block--'+block.kind}
          hidden={!!focusBlockId && focusBlockId !== block.id} data-lesson-block-id={block.id}>{body}</div>;
      })}
    </div>;
  },
);
export default ContinuousLessonEditor;
