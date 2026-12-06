import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, LoaderCircle, Quote, ScrollText } from 'lucide-react';
import { lessonService, type LessonPreview } from './service';
import type { LessonIdentity, LessonSource } from './types';
import { resourceService, resourceLocation, timecode, type ResourceItem, type ResourceSegment } from '../resources/service';
import { translate, type Language } from '../i18n';
import LessonWebPage from './LessonWebPage';
import LessonPDF from './LessonPDF';
import { ReaderSizeButton, selectedText, type ReaderFocusProps } from './LessonReaderTools';
import type { WebAnnotations } from './web-notes';
import { useReaderVisibility } from './useReaderVisibility';
import './lesson-resource-ui.css';

export { default as LessonGallery } from './LessonGallery';

type ResourceProps = ReaderFocusProps & {
  identity: LessonIdentity;
  item: ResourceItem;
  language: Language;
  onQuote: (source: LessonSource) => void;
  workspaceRevision?: number;
  webAnnotations?: WebAnnotations;
};

export default function LessonResource(props: ResourceProps) {
  const { projectId, routeId, nodeId } = props.identity;
  return (
    <ResourcePreview
      key={JSON.stringify([projectId, routeId, nodeId, props.item.id, props.item.version])}
      {...props}
    />
  );
}

function ResourcePreview({
  identity,
  item,
  language,
  onQuote,
  workspaceRevision = 0,
  webAnnotations,
  expanded,
  onExpand,
}: ResourceProps) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const {ref: readerRef, visited, activate} = useReaderVisibility(expanded);
  const [preview, setPreview] = useState<LessonPreview>();
  const [transcriptOpen,setTranscriptOpen]=useState(false);
  const [transcript,setTranscript]=useState<ResourceSegment[]>();
  const [transcriptError,setTranscriptError]=useState(false);
  const [fullTranscriptError,setFullTranscriptError]=useState(false);
  const [transcriptAttempt,setTranscriptAttempt]=useState(0);
  const [failed, setFailed] = useState(false),
    [openError, setOpenError] = useState(false);
  const [plain, setPlain] = useState(''),
    [attempt, setAttempt] = useState(0);
  const [start, setStart] = useState<number>(),
    [end, setEnd] = useState<number>();
  const media = useRef<HTMLMediaElement>(null),
    copy = useRef<HTMLPreElement>(null);
  const revision = useRef(workspaceRevision),
    requestedAt = useRef(0);
  revision.current = workspaceRevision;
  useEffect(() => {
    if (!visited) return;
    const controller = new AbortController();
    let active = true;
    requestedAt.current = revision.current;
    setFailed(false);
    void lessonService
      .preview(identity, item)
      .then(async (value) => {
        if (!active) return;
        if (value.mimeType.startsWith('text/') && value.mimeType !== 'text/uri-list') {
          const response = await fetch(value.url, { signal: controller.signal });
          if (!response.ok) throw new Error('READ_FAILED');
          const content = await response.text();
          if (!active) return;
          setPlain(content);
        }
        setPreview(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [identity.projectId, identity.routeId, identity.nodeId, item.id, item.version, attempt, visited]);

  useEffect(() => {
    if (failed && workspaceRevision > requestedAt.current) setAttempt((value) => value + 1);
  }, [failed, workspaceRevision]);

  // Read saved, time-coded material only. Never invoke the parser or start
  // transcription merely because a user views a lesson.
  useEffect(()=>{
    if(!transcriptOpen)return;
    let active=true;
    setTranscriptError(false);
    void resourceService.detail(identity.projectId,item).then(value=>{
      if(active)setTranscript((value.segments??[]).filter(segment=>segment.location.kind==='time'));
    }).catch(()=>{if(active)setTranscriptError(true)});
    return()=>{active=false};
  },[transcriptOpen,transcriptAttempt,identity.projectId,item.id,item.version,item.status,item.segmentCount]);

  function openOriginal() {
    setOpenError(false);
    void resourceService.open(identity.projectId, item).catch(() => setOpenError(true));
  }
  const mediaTime = () => Math.round((media.current?.currentTime ?? 0) * 1000);
  const mime = preview?.mimeType.split(';', 1)[0].trim() ?? '';
  const isMedia = mime.startsWith('audio/') || mime.startsWith('video/');
  const hasReadableTranscript=(isMedia || item.format==='audio' || item.format==='video') && !item.removed && (item.hasTranscript || item.positions?.some(part=>part.location.kind==='time') || item.segmentCount>0);
  const imageFrame=mime.startsWith('image/') || (!preview && /\.(?:apng|avif|bmp|gif|heic|heif|ico|jpe?g|png|svg|tiff?|webp)$/i.test(item.name));
  const pendingClass=imageFrame?'notebook-image-frame':item.format==='pdf'||item.format==='web'||item.format==='video'?'notebook-preview-placeholder--large':'';
  const jumpTo=(milliseconds:number)=>{const target=media.current;if(!target)return;try{target.currentTime=Math.max(0,milliseconds/1000)}catch{/* The original may not support seeking. */}};
  const openTranscript=()=>{
    setFullTranscriptError(false);
    void resourceService.openTranscript(identity.projectId,item).catch(()=>setFullTranscriptError(true));
  };
  const isPDF = mime === 'application/pdf',
    isWeb = mime === 'text/uri-list';
  return (
    <div ref={readerRef} onFocusCapture={activate} className="notebook-resource-preview" data-expanded={!!expanded}>
      {!preview && !failed && (
        <div className={'notebook-preview-placeholder '+pendingClass}>
          {visited?<p className="notebook-loading" role="status"><LoaderCircle aria-hidden="true"/>
            {t('正在打开资料…', 'Opening resource…')}</p>:
            <button type="button" className="notebook-inline-action" onClick={activate}>{t('打开资料预览','Open resource preview')}</button>}
        </div>
      )}
      {preview && isPDF && (
        <LessonPDF key={preview.url} url={preview.url} {...{ language, onQuote, expanded, onExpand }} />
      )}
      {preview && isWeb && (
        <LessonWebPage
          url={preview.url}
          title={item.name}
          language={language}
          showOpenOriginal={false}
          annotations={webAnnotations}
          onQuote={onQuote}
          expanded={expanded}
          onExpand={onExpand}
        />
      )}
      {preview && mime.startsWith('image/') && (
        <div className="notebook-image-frame">
          {!failed?<img src={preview.url} alt={item.name} className="notebook-image" loading="lazy" decoding="async" onError={() => setFailed(true)} />:
            <p className="notebook-muted" role="status">{t('图片无法预览','Could not display image')}</p>}
        </div>
      )}
      {preview && mime.startsWith('video/') && (
        <video
          ref={(el) => {
            media.current = el;
          }}
          src={preview.url}
          controls
          preload="metadata"
          onError={() => setFailed(true)}
        />
      )}
      {preview && mime.startsWith('audio/') && (
        <audio
          ref={(el) => {
            media.current = el;
          }}
          src={preview.url}
          controls
          preload="metadata"
          onError={() => setFailed(true)}
        />
      )}
      {plain && (
        <pre className="notebook-plain" ref={copy}>
          {plain}
        </pre>
      )}
      {isMedia && (
        <div className="notebook-source-tools notebook-reader-tools">
          <button
            type="button"
            onClick={() => {
              setStart(mediaTime());
              setEnd(undefined);
            }}
          >
            {start === undefined ? t('标记起点', 'Mark start') : timecode(start)}
          </button>
          <button
            type="button"
            disabled={start === undefined}
            onClick={() => setEnd(Math.max(start ?? 0, mediaTime()))}
          >
            {end === undefined ? t('标记终点', 'Mark end') : timecode(end)}
          </button>
          <button
            type="button"
            onClick={() =>
              onQuote({ quote: '', startMs: start ?? mediaTime(), ...(end === undefined ? {} : { endMs: end }) })
            }
          >
            <Quote />
            {start === undefined ? t('引用当前时间', 'Quote timestamp') : t('引用片段', 'Quote clip')}
          </button>
          {start !== undefined && (
            <button
              type="button"
              onClick={() => {
                setStart(undefined);
                setEnd(undefined);
              }}
            >
              {t('清除标记', 'Clear marks')}
            </button>
          )}
        </div>
      )}
      {hasReadableTranscript&&<div className="notebook-transcript">
        <button type="button" className="notebook-inline-action notebook-transcript-toggle" aria-expanded={transcriptOpen}
          onClick={()=>setTranscriptOpen(value=>!value)}>
          <ScrollText aria-hidden="true"/>{t('字幕与转写','Captions and transcript')}<ChevronDown aria-hidden="true"/>
        </button>
        {transcriptOpen&&<div className="notebook-transcript-body">
          {item.hasTranscript&&<button type="button" className="notebook-inline-action" onClick={openTranscript}>
            <ExternalLink aria-hidden="true"/>{t('查看完整转写','View full transcript')}
          </button>}
          {fullTranscriptError&&<p className="notebook-muted" role="alert">{t('暂时无法打开完整转写，请重试。','Could not open the full transcript. Try again.')}</p>}
          {transcriptError&&<div className="notebook-transcript-feedback">
            <span role="alert">{t('暂时无法读取已有文字。','Could not read the saved text.')}</span>
            <button type="button" className="notebook-inline-action" onClick={()=>setTranscriptAttempt(n=>n+1)}>{t('重试','Retry')}</button>
          </div>}
          {!transcriptError&&!transcript&&<p className="notebook-loading" role="status"><LoaderCircle aria-hidden="true"/>{t('读取已有文字…','Reading saved text…')}</p>}
          {!transcriptError&&transcript?.length===0&&!item.hasTranscript&&<p className="notebook-muted">{t('暂无带时间码的字幕。','No timestamped captions are available.')}</p>}
          {!!transcript?.length&&<ol className="notebook-transcript-lines" aria-label={t('时间码文字','Timestamped text')}>
            {transcript.map(segment=><li key={segment.id}>
              <button type="button" className="notebook-inline-action notebook-transcript-time" disabled={!isMedia||failed} onClick={()=>jumpTo(segment.location.start)}
                aria-label={t('跳转至 ','Seek to ')+timecode(segment.location.start)}>{resourceLocation(segment.location,language)}</button>
              <span>{segment.text}</span>
              <button type="button" className="notebook-inline-action" aria-label={t('引用 ','Quote ')+timecode(segment.location.start)}
                onClick={()=>onQuote({quote:segment.text,startMs:segment.location.start,...(segment.location.end===undefined?{}:{endMs:segment.location.end})})}><Quote aria-hidden="true"/></button>
            </li>)}
          </ol>}
        </div>}
      </div>}
      <div className="notebook-reader-originals">
        {plain && (
          <button
            type="button"
            className="notebook-inline-action"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onQuote({ quote: selectedText(copy.current) })}
          >
            <Quote />
            {t('引用所选文字', 'Quote selection')}
          </button>
        )}
        {preview && !isWeb && !isPDF && <ReaderSizeButton {...{ language, expanded, onExpand }} />}
        <button type="button" className="notebook-inline-action" onClick={openOriginal}>
          <ExternalLink />
          {t('打开原件', 'Open original')}
        </button>
      </div>
      {(openError || failed) && (
        <p className="notebook-muted" role="status">
          {openError
            ? t('原件不可用，请重新添加资料。', 'The original is unavailable. Add the resource again.')
            : t('此资料可通过原件查看。', 'Open the original to view this resource.')}
        </p>
      )}
    </div>
  );
}
