import {useCallback, useEffect, useMemo, useRef, useState, type RefObject} from 'react';
import {StickyNote} from 'lucide-react';
import {translate, type Language} from '../i18n';
import {timecode} from '../resources/service';
import {timeMarkers, type TimedNote} from './media-note-markers';
import {noteName} from './note-display';
import type {LessonNoteTools} from './types';

type Props = {
  media: RefObject<HTMLMediaElement | null>;
  noteTools: LessonNoteTools;
  language: Language;
};

function seek(media: HTMLMediaElement, ms: number) {
  if (!Number.isFinite(ms) || ms < 0 || ms > Math.round(media.duration * 1000)) return false;
  try {
    media.pause();
    media.currentTime = ms / 1000;
    return true;
  } catch {
    return false;
  }
}

export default function MediaNoteTools({media, language, noteTools}: Props) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [paused, setPaused] = useState(true);
  const rail = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [open, setOpen] = useState<number>();
  const {records, target, onLocate, bindSource} = noteTools;
  const handled = useRef<number>(undefined);
  useEffect(() => {
    if (!rail.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(rail.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const player = media.current;
    if (!player) return;
    const sync = () => {
      setCurrent(Math.round(player.currentTime * 1000));
      setDuration(Number.isFinite(player.duration) ? Math.round(player.duration * 1000) : 0);
      setPaused(player.paused);
    };
    sync();
    const events = ['loadedmetadata', 'durationchange', 'timeupdate', 'seeked', 'pause', 'play'];
    for (const event of events) player.addEventListener(event, sync);
    return () => {
      for (const event of events) player.removeEventListener(event, sync);
    };
  }, [media]);

  useEffect(() => {
    const player = media.current;
    if (!target || !player || handled.current === target.request || !duration) return;
    handled.current = target.request;
    const {startMs, page, quote} = target.source;
    onLocate(target.request, startMs === undefined ? page === undefined && !quote : seek(player, startMs));
  }, [target, duration, media, onLocate]);

  const currentSource = useCallback(() => {
    const player = media.current;
    if (!player || player.error || player.readyState < 1 || !Number.isFinite(player.currentTime)) return;
    player.pause();
    return {quote: '', startMs: Math.round(player.currentTime * 1000)};
  }, [media]);
  useEffect(() => {
    bindSource?.(currentSource);
    return () => bindSource?.(undefined);
  }, [bindSource, currentSource]);

  function addNote() {
    const source = currentSource();
    if (source) noteTools.onCreate(source);
  }

  const groups = useMemo(() => timeMarkers(records, duration, width), [records, duration, width]);
  const active = groups.find(group => group.ms === open && group.notes.length > 1);
  function openNote(note: TimedNote) {
    if (media.current) seek(media.current, note.source.startMs);
    setOpen(undefined);
    noteTools.onOpen(note.id);
  }
  const percent = (ms: number) => (duration ? Math.min(100, ms * 100 / duration) : 0) + '%';
  return <div className="notebook-media-notes">
    <button type="button" className="notebook-media-note" disabled={!duration} onClick={addNote}>
      <StickyNote aria-hidden="true"/>{paused ? t('记笔记', 'Add note') : t('暂停并记笔记', 'Pause and note')}
      <span>{timecode(current)}</span>
    </button>
    <div ref={rail} className="notebook-note-timeline" role="group" aria-label={t('笔记时间轴', 'Note timeline')}
      onBlur={event => {if (!event.currentTarget.contains(event.relatedTarget)) setOpen(undefined);}}
      onKeyDown={event => {if (event.key === 'Escape' && active) {event.stopPropagation(); setOpen(undefined);}}}>
      <span className="notebook-note-progress" style={{width: percent(current)}}/>
      {groups.map(({ms, notes}) => {
        const single = notes.length === 1;
        const label = timecode(ms) + ' · ' + (single ? noteName(notes[0], language) : notes.length + t(' 条笔记', ' notes'));
        return <button key={ms} type="button" className="notebook-time-note" title={label} aria-label={label}
          aria-expanded={single ? undefined : active?.ms === ms} style={{left: percent(ms)}}
          onClick={event => {
            if (single) return openNote(notes[0]);
            event.currentTarget.focus({preventScroll: true});
            setOpen(open === ms ? undefined : ms);
          }}>
          {single ? <StickyNote aria-hidden="true"/> : notes.length}
        </button>;
      })}
      {active && <div className="notebook-time-list" onMouseDown={event => event.preventDefault()}
        style={{left: 'clamp(0px, calc(' + percent(active.ms) + ' - 115px), 100% - 230px)'}}>
        {active.notes.map(note => <button key={note.id} type="button" onClick={() => openNote(note)}>
          <span>{timecode(note.source.startMs)}</span>{noteName(note, language)}
        </button>)}
      </div>}
    </div>
    <span>{timecode(duration)}</span>
  </div>;
}
