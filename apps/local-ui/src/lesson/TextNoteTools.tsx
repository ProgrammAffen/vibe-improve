import {useEffect, useRef, useState, type RefObject} from 'react';
import {MessageCircle, StickyNote} from 'lucide-react';
import {translate, type Language} from '../i18n';
import {noteName} from './note-display';
import {locateSource, noteRange, selectedSource} from './note-range';
import type {LessonNoteTools, LessonSource} from './types';

type Props = {
  container: RefObject<HTMLElement | null>;
  pane: RefObject<HTMLElement | null>;
  page?: number;
  language: Language;
  noteTools: LessonNoteTools;
  onQuote: (source: LessonSource) => void;
};
type SelectionMenu = {source: LessonSource; x: number; y: number; above: boolean};
type Marker = {id: string; top: number; lane: number};

export default function TextNoteTools({container, pane, language, page, noteTools, onQuote}: Props) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [selection, setSelection] = useState<SelectionMenu>();
  const [markers, setMarkers] = useState<Marker[]>([]);
  const {target, records, onLocate, bindSource} = noteTools;
  const handled = useRef<number>(undefined);

  useEffect(() => {
    // The PDF reader also captures the page when there is no text layer.
    if (page !== undefined || !bindSource) return;
    bindSource(() => container.current ? selectedSource(container.current) : undefined);
    return () => bindSource(undefined);
  }, [page, container, bindSource]);

  useEffect(() => {
    if (!target || handled.current === target.request || (page && target.source.page !== page)) return;
    const root = container.current;
    if (!root || !pane.current) return;
    handled.current = target.request;
    if (target.source.page !== page || target.source.startMs !== undefined || target.source.web) onLocate(target.request, false);
    else if (target.source.quote) onLocate(target.request, locateSource(root, target.source));
    else {
      pane.current.scrollTo(0, 0);
      onLocate(target.request, true);
    }
  }, [target, container, pane, page, onLocate]);

  useEffect(() => {
    const root = container.current, scroll = pane.current;
    if (!root || !scroll) return;
    const clear = () => setSelection(undefined);
    const show = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key === 'Escape') return clear();
      const source = selectedSource(root);
      if (!source) return clear();
      const range = document.getSelection()!.getRangeAt(0);
      const first = range.getClientRects()[0];
      if (!first) return clear();
      const paneRect = scroll.getBoundingClientRect();
      const above = first.top - Math.max(0, paneRect.top) >= 44;
      setSelection({
        source: page ? {...source, page} : source,
        x: Math.max(92, Math.min(paneRect.width - 92, first.left - paneRect.left + first.width / 2)),
        y: (above ? first.top : first.bottom) - paneRect.top,
        above,
      });
    };
    scroll.addEventListener('pointerup', show);
    scroll.addEventListener('keyup', show);
    scroll.addEventListener('scroll', clear);
    const deselect = () => {
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || !root.contains(selection.anchorNode)) clear();
    };
    document.addEventListener('selectionchange', deselect);
    return () => {
      scroll.removeEventListener('pointerup', show);
      scroll.removeEventListener('keyup', show);
      scroll.removeEventListener('scroll', clear);
      document.removeEventListener('selectionchange', deselect);
    };
  }, [container, pane, page]);

  // Typing into a note changes its title/body but not the source geometry.
  const anchors = records.filter(record => record.kind === 'note' && record.source && record.source.page === page);
  const anchorKey = JSON.stringify(anchors.map(({id, source}) => [id, source]));
  useEffect(() => {
    const root = container.current, scroll = pane.current;
    if (!root || !scroll) return;
    const notes = anchors.map(({id, source}) => ({id, range: source?.quote ? noteRange(root, source) : null}))
      .filter(note => note.range !== undefined);
    const name = 'notebook-reader-note';
    const highlight = typeof Highlight !== 'undefined' && CSS.highlights
      ? CSS.highlights.get(name) ?? new Highlight() : undefined;
    if (highlight && notes.length) {
      for (const {range} of notes) if (range) highlight.add(range);
      CSS.highlights.set(name, highlight);
    }

    const place = () => {
      const bounds = scroll.getBoundingClientRect();
      const visible: Marker[] = [];
      for (const {id, range} of notes) {
        const y = range ? (range.getClientRects()[0]?.top ?? -Infinity) - bounds.top : 6;
        if (y < 0 || y >= scroll.clientHeight) continue;
        const top = Math.max(0, Math.min(y, scroll.clientHeight - 23));
        let lane = 0;
        while (visible.some(mark => mark.lane === lane && Math.abs(top - mark.top) < 24)) lane++;
        visible.push({id, top, lane});
      }
      setMarkers(visible);
    };
    place();
    if (!notes.length) return;
    const observer = new ResizeObserver(place);
    observer.observe(scroll);
    scroll.addEventListener('scroll', place);
    return () => {
      observer.disconnect();
      scroll.removeEventListener('scroll', place);
      if (highlight) for (const {range} of notes) if (range) highlight.delete(range);
    };
  }, [container, pane, page, anchorKey]);

  return <>
    {markers.map(({id, top, lane}) => {
      const record = anchors.find(note => note.id === id);
      if (!record) return null;
      const label = t('查看笔记 ', 'Open note ') + noteName(record, language);
      return <button type="button" key={id} className="notebook-margin-note" style={{top, right: 14 + lane * 24}}
        title={label} aria-label={label} onClick={() => noteTools.onOpen(id)}><StickyNote aria-hidden="true"/></button>;
    })}
    {selection && <div className="notebook-selection-tools" data-above={selection.above}
      onMouseDown={event => event.preventDefault()}
      style={{left: selection.x, top: selection.y}}>
      <button type="button" data-action="ask" onClick={() => {onQuote(selection.source); setSelection(undefined);}}>
        <MessageCircle aria-hidden="true"/>{t('提问', 'Ask')}
      </button>
      <button type="button" data-action="note" onClick={() => {noteTools.onCreate(selection.source); setSelection(undefined);}}>
        <StickyNote aria-hidden="true"/>{t('记笔记', 'Add note')}
      </button>
    </div>}
  </>;
}
