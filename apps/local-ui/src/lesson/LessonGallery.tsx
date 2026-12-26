import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, Quote } from 'lucide-react';
import { translate, type Language } from '../i18n';
import { isResourceMissing, resourceKey, resourceMessage, resourceService, type ResourceItem } from '../resources/service';
import { lessonService } from './service';
import type { LessonIdentity, LessonSource } from './types';
import { ReaderSizeButton, type ReaderFocusProps } from './LessonReaderTools';
import './lesson-readers.css';
import {useReaderVisibility} from './useReaderVisibility';
import {lessonPreviewKind,missingLessonPreviewURL} from './lesson-text-preview';

type GalleryProps = ReaderFocusProps & {
  identity: LessonIdentity;
  items: ResourceItem[];
  language: Language;
  workspaceRevision?: number;
  onQuote: (source: LessonSource, item: ResourceItem) => void;
};
type GalleryPreview = {url:string; missing?:boolean};

export default function LessonGallery(props: GalleryProps) {
  const { projectId, routeId, nodeId } = props.identity;
  return <Gallery key={JSON.stringify([projectId, routeId, nodeId])} {...props} />;
}

function Gallery({ identity, items, language, workspaceRevision = 0, expanded, onExpand, onQuote }: GalleryProps) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const {ref: readerRef,visited,activate}=useReaderVisibility(expanded);
  const [chosen, setChosen] = useState('');
  const [retry,setRetry]=useState(0);
  const [results, setResults] = useState<Record<string, GalleryPreview>>({});
  const [openError, setOpenError] = useState<{key:string;missing:boolean}>(),
    [broken, setBroken] = useState('');
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => resourceKey(item) === chosen),
  );
  const active = items[activeIndex],
    activeKey = active ? resourceKey(active) : '';
  const thumbnails = useRef<HTMLDivElement>(null);
  const previews = useRef(new Map<string, { promise: Promise<GalleryPreview>; failed: boolean; revision: number }>());
  const selection = JSON.stringify(items.map(({ id, version }) => ({ id, version })));

  useEffect(() => {
    if (!visited) return;
    let current = true;
    const refs = JSON.parse(selection) as { id: string; version: string }[];
    const keep = new Set(refs.map(resourceKey));
    for (const key of previews.current.keys()) if (!keep.has(key)) previews.current.delete(key);
    for (const ref of refs) {
      const key = resourceKey(ref);
      let entry = previews.current.get(key);
      if (!entry || (entry.failed && entry.revision < workspaceRevision)) {
        const promise:Promise<GalleryPreview> = lessonService
          .preview(identity, ref)
          .then((value) => ({url:lessonPreviewKind(value.mimeType) === 'image' ? value.url : ''}))
          .catch((cause) => ({url:'',missing:isResourceMissing(cause)}));
        entry = { promise, failed: false, revision: workspaceRevision };
        const request = entry;
        void promise.then((result) => {
          request.failed = !result.url;
        });
        previews.current.set(key, entry);
      }
      void entry.promise.then((result) => {
        if (current) setResults((previous) => (previous[key] === result ? previous : { ...previous, [key]: result }));
      });
    }
    return () => {
      current = false;
    };
  }, [identity.projectId, identity.routeId, identity.nodeId, selection, workspaceRevision, visited, retry]);

  useEffect(() => {
    const strip = thumbnails.current,
      thumb = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!strip || !thumb) return;
    const bounds = strip.getBoundingClientRect(),
      position = thumb.getBoundingClientRect();
    if (position.left < bounds.left) strip.scrollLeft += position.left - bounds.left;
    else if (position.right > bounds.right) strip.scrollLeft += position.right - bounds.right;
  }, [activeKey]);

  if (!active)
    return (
      <p className="notebook-muted">
        {t('图片组中暂无可用图片。', 'There are no available images in this group.')}
      </p>
    );
  const result = results[activeKey], src = result?.url;
  const missing = result?.missing || (openError?.key===activeKey && openError.missing);
  const numbered = t('第 ' + (activeIndex + 1) + ' 张', 'Image ' + (activeIndex + 1));
  function move(delta: number) {
    const next = items[activeIndex + delta];
    if (next) setChosen(resourceKey(next));
  }
  return (
    <div ref={readerRef} onFocusCapture={activate}>
    <section
      className="notebook-gallery"
      data-expanded={!!expanded}
      aria-label={t('图片组', 'Image gallery')}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        const delta = e.key === 'ArrowLeft' ? -1 : 1;
        if (thumbnails.current?.contains(document.activeElement))
          thumbnails.current.querySelectorAll('button')[activeIndex + delta]?.focus({ preventScroll: true });
        move(delta);
      }}
    >
      <div className="notebook-gallery-frame">
        {src && broken !== src && !missing ? (
          <img src={src} alt={active.name} loading="lazy" decoding="async" onError={() => {
            setBroken(src);
            void missingLessonPreviewURL(src).then(missing=>{
              if(missing)setResults(previous=>previous[activeKey]?.url===src?
                {...previous,[activeKey]:{url:src,missing:true}}:previous);
            });
          }} />
        ) : (
          <span role="status">
            {missing ? resourceMessage('RESOURCE_MISSING',language) : src === undefined
              ? t('正在打开图片…', 'Opening image…')
              : t('此图片无法预览。', 'This image could not be displayed.')}
          </span>
        )}
        <button
          type="button"
          className="notebook-gallery-prev"
          aria-label={t('上一张', 'Previous image')}
          disabled={activeIndex === 0}
          onClick={() => move(-1)}
        >
          <ArrowLeft />
        </button>
        <button
          type="button"
          className="notebook-gallery-next"
          aria-label={t('下一张', 'Next image')}
          disabled={activeIndex === items.length - 1}
          onClick={() => move(1)}
        >
          <ArrowRight />
        </button>
      </div>
      <div className="notebook-gallery-caption" aria-live="polite">
        <strong>{active.name}</strong>
        <span>
          {activeIndex + 1} / {items.length}
        </span>
      </div>
      <div
        className="notebook-gallery-thumbs"
        ref={thumbnails}
        role="group"
        aria-label={t('缩略图', 'Thumbnails')}
      >
        {items.map((item, index) => {
          const key = resourceKey(item);
          return (
            <button
              type="button"
              key={key}
              aria-label={t('第 ' + (index + 1) + ' 张', 'Image ' + (index + 1)) + ' · ' + item.name}
              aria-pressed={key === activeKey}
              tabIndex={key === activeKey ? 0 : -1}
              onClick={() => setChosen(key)}
            >
              {results[key]?.url ? <img src={results[key].url} alt="" loading="lazy" /> : <span>{index + 1}</span>}
            </button>
          );
        })}
      </div>
      <div className="notebook-reader-originals">
        <button
          type="button"
          className="notebook-inline-action"
          onClick={() => onQuote({ quote: numbered + ' · ' + active.name }, active)}
        >
          <Quote />
          {t('引用当前图片', 'Quote image')}
        </button>
        <ReaderSizeButton {...{ language, expanded, onExpand }} />
        {missing&&<button type="button" className="notebook-inline-action" onClick={()=>{
          previews.current.delete(activeKey);
          setOpenError(undefined);
          setBroken('');
          setResults(previous=>{const next={...previous};delete next[activeKey];return next;});
          setRetry(value=>value+1);
        }}>{t('重试','Retry')}</button>}
        <button
          type="button"
          className="notebook-inline-action"
          onClick={() => {
            setOpenError(undefined);
            void resourceService.open(identity.projectId, active).catch(cause => setOpenError({key:activeKey,missing:isResourceMissing(cause)}));
          }}
        >
          <ExternalLink />
          {t('打开原件', 'Open original')}
        </button>
      </div>
      {openError?.key === activeKey && !missing && (
        <p className="notebook-muted" role="status">
          {t('暂时无法打开该图片原件。', 'The original image could not be opened.')}
        </p>
      )}
    </section>
    </div>
  );
}
