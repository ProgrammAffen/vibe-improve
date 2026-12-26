import {useEffect, useMemo, useRef, useState} from 'react';
import {ExternalLink, LoaderCircle, MessageCircle, RotateCw, StickyNote} from 'lucide-react';
import {translate, type Language} from '../i18n';
import type {LessonNoteTools, LessonSource} from './types';
import {safeLink} from '../lesson-editor/import-content';
import {ReaderSizeButton, type ReaderFocusProps} from './LessonReaderTools';
import {useReaderVisibility} from './useReaderVisibility';
import {readInlineGeometry, type InlineGeometry} from './inline-web-geometry';
import './lesson-readers.css';
import {readWebNoteRequest, readWebQuoteRequest, readWebSideNoteRequest, webSelectionSource, webNotes, type WebAnnotations} from './web-notes';

type WebPageState = 'loading' | 'ready' | 'failed';
const stateEvent = 'vibe-inline-browser-state';
const noteEvent = 'vibe-inline-note';

// Share listeners across all web cards, including notebooks with many links.
type Watch = (slot: HTMLElement, sync: () => void) => () => void;
let watchSlots: Watch | null = null;

function watchSlot(slot: HTMLElement, sync: () => void): () => void {
  watchSlots ??= createWatcher();
  return watchSlots(slot, sync);
}

function createWatcher(): Watch {
  const slots = new Map<HTMLElement, () => void>();
  let animation: number | null = null;
  function schedule() {
    if (animation !== null) return;
    animation = requestAnimationFrame(() => {
      animation = null;
      for (const sync of slots.values()) sync();
    });
  }
  const resize = new ResizeObserver(schedule);
  const mutations = new MutationObserver(schedule);
  function start() {
    resize.observe(document.documentElement);
    mutations.observe(document.body, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['open', 'class', 'style', 'inert', 'hidden', 'aria-hidden', 'data-inline-web-paused', 'data-lesson-theme'],
    });
    window.addEventListener('scroll', schedule, {capture: true, passive: true});
    window.addEventListener('resize', schedule);
    document.addEventListener('load', schedule, true);
    document.addEventListener('transitionend', schedule, true);
    document.addEventListener('visibilitychange', schedule);
  }
  return (slot, sync) => {
    if (!slots.size) start();
    slots.set(slot, sync);
    resize.observe(slot);
    schedule();
    return () => {
      slots.delete(slot);
      resize.unobserve(slot);
      if (slots.size) return;
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('load', schedule, true);
      document.removeEventListener('transitionend', schedule, true);
      document.removeEventListener('visibilitychange', schedule);
      if (animation !== null) cancelAnimationFrame(animation);
      watchSlots = null;
    };
  };
}

function nativeBrowser() {
  if (typeof window === 'undefined' || window.vibeNative?.inlineWeb !== true) return undefined;
  return window.vibeNative.projects;
}

// The native selection toolbar sits above the external page. Source its palette
// from the trusted notebook, independently of the website's styles.
function selectionPalette(slot: HTMLElement) {
  const style = getComputedStyle(slot);
  const color = (name: string) => style.getPropertyValue('--nb-' + name).trim();
  const colors = {top: color('shell-light'), bottom: color('shell'), accent: color('gold-light-solid'), ink: color('light-ink')};
  return Object.values(colors).every(value => /^#[0-9a-f]{6}$/i.test(value)) ? colors : undefined;
}

export default function LessonWebPage({url, title, language, showOpenOriginal = true, annotations, noteTools, expanded, onExpand, onQuote}: ReaderFocusProps & {
  url: string;
  title?: string;
  language: Language;
  showOpenOriginal?: boolean;
  annotations?: WebAnnotations;
  noteTools?: LessonNoteTools;
  onQuote?: (source: LessonSource) => void;
}) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const address = safeLink(url);
  const native = nativeBrowser();
  const desktop = typeof window === 'undefined' ? undefined : window.vibeNative?.projects;
  const sideNotes = !!(native && noteTools && window.vibeNative?.inlineWebSideNotes);
  const canAnnotate = sideNotes || !!(native && annotations && window.vibeNative?.inlineWebNotes === true);
  const canQuote = !!(native && onQuote && window.vibeNative?.inlineWebQuotes);
  const target = noteTools?.target;
  const {ref:slot,visited,activate}=useReaderVisibility(expanded || !!target);
  const session = useRef<{beginNote: () => void; quoteSelection: () => void; syncNotes: () => void; locate: (id: string) => Promise<boolean>} | null>(null);
  const [state, setState] = useState<WebPageState>('loading');
  const [attempt, setAttempt] = useState(0);
  const [noteHint, setNoteHint] = useState(false);
  const [noteVersion, setNoteVersion] = useState(0);
  const [originalError, setOriginalError] = useState<string | null>(null);
  const records = sideNotes ? noteTools?.records : annotations?.records;
  const notes = useMemo(() => canAnnotate && records ? webNotes(records, sideNotes) : [], [canAnnotate, records, sideNotes]);
  const noteProps = useRef({annotations, language, notes, onQuote, noteTools});
  noteProps.current = {annotations, language, notes, onQuote, noteTools};

  useEffect(() => {
    const element = slot.current;
    if (!visited || !element || !native || !address) return;
    const bridge = native;
    const id = crypto.randomUUID();
    const notebook = element.closest<HTMLElement>('[data-lesson-theme]');
    let theme = notebook?.dataset.lessonTheme;
    let selectionColors = selectionPalette(element);
    let active = true;
    let lastVisible: InlineGeometry | undefined;
    let lastUpdate = '';
    let rejected = false;
    let registered = false;
    let savingNote = false;
    let lastNotes = '';
    setState('loading');
    setNoteHint(false);

    function onState(event: Event) {
      const value = (event as CustomEvent).detail;
      if (value?.id === id && ['loading', 'ready', 'failed'].includes(value.state)) setState(value.state);
    }
    function syncNotes() {
      if (!active || !registered || rejected || !(canAnnotate || canQuote) || savingNote) return;
      const {language, notes} = noteProps.current;
      const key = JSON.stringify({language, notes, selectionColors});
      if (key === lastNotes) return;
      lastNotes = key;
      void bridge.request('browser.inline.notes', {
        id, language, notes, ...(selectionColors && {selectionColors}), ...(canQuote && {canQuote: true}),
        ...(sideNotes && {sideNotes: true}),
      }).catch(() => {
        if (lastNotes === key) lastNotes = '';
      });
    }
    async function onNote(event: Event) {
      const detail = (event as CustomEvent).detail;
      if (!active || rejected) return;
      const selected = canQuote && readWebQuoteRequest(detail, id);
      if (selected) { setNoteHint(false); noteProps.current.onQuote?.(selected); return; }
      if (sideNotes) {
        const action = readWebSideNoteRequest(detail, id, noteProps.current.notes);
        if (!action) return;
        setNoteHint(false);
        if (action.action === 'createNote') noteProps.current.noteTools?.onCreate(action.source);
        else noteProps.current.noteTools?.onOpen(action.recordId);
        return;
      }
      const request = readWebNoteRequest(detail, id);
      const commit = noteProps.current.annotations?.commit;
      if (!request || !commit || !active || rejected || savingNote) return;
      savingNote = true;
      setNoteHint(false);
      try {
        const ok = await commit(request.action, request.note).catch(() => false);
        if (active) await bridge.request('browser.inline.note.resolve', {id, requestId: request.requestId, ok});
      } catch {
        // An unmounted native card no longer has a pending editor to acknowledge.
      } finally {
        savingNote = false;
        if (active) setNoteVersion(value => value + 1);
      }
    }
    const page = {
      syncNotes,
      async locate(recordId: string) {
        if (!registered || rejected || !active) return false;
        return await bridge.request('browser.inline.note.locate', {id, recordId}) === true;
      },
      async quoteSelection() {
        if (!registered || rejected) return;
        let source: LessonSource | undefined;
        try {source = webSelectionSource(await bridge.request('browser.inline.selection', {id}));} catch { /* The tab may have closed. */ }
        if (!active) return;
        setNoteHint(!source);
        if (source) noteProps.current.onQuote?.(source);
      },
      beginNote() {
        if (!registered || rejected || savingNote) return;
        void bridge.request('browser.inline.note.begin', {id})
          .then(result => {if (active) setNoteHint(result === false);})
          .catch(() => {if (active) setNoteHint(true);});
      },
    };
    session.current = page;
    window.addEventListener(stateEvent, onState);
    if (canAnnotate || canQuote) window.addEventListener(noteEvent, onNote);
    const unwatch = watchSlot(element, () => {
      if (!active || rejected || !element.isConnected) return;
      if (theme !== notebook?.dataset.lessonTheme) {
        theme = notebook?.dataset.lessonTheme;
        selectionColors = selectionPalette(element);
        syncNotes();
      }
      const geometry = readInlineGeometry(element);
      if (geometry.clip.width > 0) lastVisible = geometry;
      else if (!lastVisible) return; // Defer creating the native view until it can be read.
      else geometry.frame = lastVisible.frame;
      const key = JSON.stringify(geometry);
      if (lastUpdate === key) return;
      lastUpdate = key;
      void native.request('browser.inline.update', {id, url: address, ...geometry}).then(result => {
        if (result === false) throw new Error('BROWSER_INLINE_UNAVAILABLE');
        registered = true;
        syncNotes();
      }).catch(() => {
        if (!active) return;
        rejected = true;
        setState('failed');
        void native.request('browser.inline.remove', {id}).catch(() => {});
      });
    });
    return () => {
      active = false;
      if (session.current === page) session.current = null;
      window.removeEventListener(stateEvent, onState);
      if (canAnnotate || canQuote) window.removeEventListener(noteEvent, onNote);
      unwatch();
      if (lastVisible) void native.request('browser.inline.remove', {id}).catch(() => {});
    };
  }, [address, attempt, canAnnotate, canQuote, native, sideNotes, visited]);

  useEffect(() => {session.current?.syncNotes();}, [language, notes, noteVersion]);

  useEffect(() => {
    if (!target) return;
    const {recordId, request, source} = target;
    let cancelled = false;
    let retry: number;
    const finish = (found: boolean) => {
      const tools = noteProps.current.noteTools;
      if (cancelled || tools?.target?.request !== request) return;
      cancelled = true;
      window.clearTimeout(timeout);
      window.clearTimeout(retry);
      tools.onLocate(request, found);
    };
    const timeout = window.setTimeout(() => finish(false), 15000);
    const locate = async (remaining: number) => {
      const anchor = noteProps.current.notes.find(note => note.id === recordId)?.anchor;
      if (!sideNotes || !address || state === 'failed' || !source.web || !anchor ||
          anchor.url !== source.web.url || anchor.quote !== source.quote ||
          anchor.prefix !== source.web.prefix || anchor.suffix !== source.web.suffix) return finish(false);
      if (state !== 'ready') return;
      // WebKit reports readiness on commit, before the isolated script and DOM are necessarily ready.
      const found = await session.current?.locate(recordId).catch(() => false);
      if (cancelled) return;
      if (found || !remaining) finish(!!found);
      else retry = window.setTimeout(() => locate(remaining - 1), 220);
    };
    void locate(8);
    return () => {cancelled = true; window.clearTimeout(timeout); window.clearTimeout(retry);};
  }, [address, attempt, sideNotes, state, target?.request, target?.recordId]);

  if (!address) return <p className="notebook-muted">{t('网页地址不可用。', 'This web address is unavailable.')}</p>;
  const original = (
    <>
      <a className="notebook-inline-action notebook-web-original" href={address} target="_blank" rel="noreferrer" title={address}
        onClick={desktop ? event => {
          event.preventDefault();
          setOriginalError(null);
          void desktop.request('browser.openExternal', {url: address}).then(result => {
            if (result === false) setOriginalError(address);
          }).catch(() => setOriginalError(address));
        } : undefined}>
        <ExternalLink aria-hidden="true" />
        {showOpenOriginal ? t('打开原件', 'Open original') : address}
      </a>
      {originalError === address && <p className="notebook-muted" role="status">{t('暂时无法打开外部浏览器。', 'Could not open the external browser.')}</p>}
    </>
  );
  if (!native) return original;
  return <section onFocusCapture={activate} className="notebook-web-page" data-expanded={!!expanded} aria-label={title || t('网页资料', 'Web resource')}>
    <div className="notebook-web-slot" ref={slot} data-state={state} aria-busy={state === 'loading'}>
      {state === 'loading' && <p className="notebook-loading" role="status"><LoaderCircle aria-hidden="true" />{t('正在加载网页…', 'Loading page…')}</p>}
      {state === 'failed' && <div className="notebook-web-failure">
        <p className="notebook-muted" role="status">{t('暂时无法在此显示网页。', 'This page cannot be displayed here.')}</p>
        <button type="button" className="notebook-inline-action" onClick={() => {setState('loading'); setAttempt(value => value + 1);}}>
          <RotateCw aria-hidden="true" />{t('重试', 'Try again')}
        </button>
      </div>}
    </div>
    <div className="notebook-web-note-tools">
      <ReaderSizeButton {...{language,expanded,onExpand}} />
      {canQuote && state === 'ready' && <button type="button" className="notebook-inline-action"
        onMouseDown={event => event.preventDefault()} onClick={() => session.current?.quoteSelection()}>
        <MessageCircle aria-hidden="true" />{t('就选段提问', 'Ask about selection')}
      </button>}
      {canAnnotate && state === 'ready' && <button type="button" className="notebook-inline-action"
        onMouseDown={event => event.preventDefault()} onClick={() => session.current?.beginNote()}>
        <StickyNote aria-hidden="true" />{t('网页笔记', 'Page note')}
      </button>}
      {noteHint && <small role="status">{t('先选中网页里的文字。', 'Select text on the page first.')}</small>}
      {showOpenOriginal && original}
    </div>
  </section>;
}
