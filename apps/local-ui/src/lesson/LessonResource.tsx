import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, LoaderCircle, Quote, RefreshCw, ScrollText } from 'lucide-react';
import { lessonService, type LessonPreview } from './service';
import type { LessonIdentity, LessonNoteTools, LessonSource } from './types';
import { resourceService, resourceLocation, resourceMessage, isResourceMissing, timecode, type ResourceItem, type ResourceSegment } from '../resources/service';
import { translate, type Language } from '../i18n';
import LessonWebPage from './LessonWebPage';
import LessonPDF from './LessonPDF';
import MediaNoteTools from './MediaNoteTools';
import TextNoteTools from './TextNoteTools';
import { ReaderSizeButton, selectedText, type ReaderFocusProps } from './LessonReaderTools';
import type { WebAnnotations } from './web-notes';
import { useReaderVisibility } from './useReaderVisibility';
import { isLessonImageResource, lessonPreviewKind, missingLessonPreviewURL, readLessonTextPreview, type LessonTextPreview } from './lesson-text-preview';
import GameButton from '../components/GameButton';
import './lesson-resource-ui.css';

export { default as LessonGallery } from './LessonGallery';

type ResourceProps = ReaderFocusProps & {
  identity: LessonIdentity;
  item: ResourceItem;
  language: Language;
  onQuote: (source: LessonSource) => void;
  workspaceRevision?: number;
  webAnnotations?: WebAnnotations;
  noteTools?: LessonNoteTools;
  onRefreshSource?: () => Promise<void>;
  refreshDisabled?: boolean;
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
  noteTools,
  expanded,
  onExpand,
  onRefreshSource,
  refreshDisabled,
}: ResourceProps) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const {ref: readerRef, visited, activate} = useReaderVisibility(expanded || !!noteTools?.target);
  const [preview, setPreview] = useState<LessonPreview>();
  const currentPreviewURL=useRef<string|undefined>(undefined);
  currentPreviewURL.current=preview?.url;
  const [transcriptOpen,setTranscriptOpen]=useState(false);
  const [transcript,setTranscript]=useState<ResourceSegment[]>();
  const [transcriptError,setTranscriptError]=useState(false);
  const [fullTranscriptError,setFullTranscriptError]=useState(false);
  const [transcriptAttempt,setTranscriptAttempt]=useState(0);
  const [failed, setFailed] = useState(false),
    [openError, setOpenError] = useState<'missing' | 'unavailable'>();
  const [previewError, setPreviewError] = useState<'changed' | 'missing' | 'source' | 'encoding' | 'read' | 'unsupported'>();
  const [refreshingSource,setRefreshingSource]=useState(false);
  const [refreshSourceError,setRefreshSourceError]=useState('');
  const [plain, setPlain] = useState<LessonTextPreview>(),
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
    setOpenError(undefined);
    setPreviewError(undefined);
    setPlain(undefined);
    setPreview(undefined);
    void lessonService
      .preview(identity, item)
      .then(async (value) => {
        if (!active) return;
        const kind = lessonPreviewKind(value.mimeType);
        if (!kind) throw new Error('LESSON_RESOURCE_UNSUPPORTED');
        if (kind === 'text') {
          const response = await fetch(value.url, { signal: controller.signal });
          const content = await readLessonTextPreview(response, undefined, value.mimeType);
          if (!active) return;
          setPlain(content);
        }
        setPreview(value);
      })
      .catch((cause) => {
        if (!active) return;
        const message = String(cause);
        if (isResourceMissing(cause)) setPreviewError('missing');
        else if (message.includes('LESSON_RESOURCE_CHANGED')) setPreviewError('changed');
        else if (message.includes('LESSON_RESOURCE_UNAVAILABLE')) setPreviewError('source');
        else if (message.includes('LESSON_TEXT_ENCODING')) setPreviewError('encoding');
        else if (message.includes('LESSON_TEXT_READ_FAILED')) setPreviewError('read');
        else if (message.includes('LESSON_RESOURCE_UNSUPPORTED')) setPreviewError('unsupported');
        setFailed(true);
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
    setOpenError(undefined);
    void resourceService.open(identity.projectId, item).catch(cause => setOpenError(isResourceMissing(cause)?'missing':'unavailable'));
  }
  function onPreviewLoadFailure(markFailed=true) {
    if(markFailed)setFailed(true);
    const url=currentPreviewURL.current;
    if(!url)return;
    void missingLessonPreviewURL(url).then(missing=>{
      if(missing&&currentPreviewURL.current===url){setPreviewError('missing');setFailed(true);}
    });
  }
  async function refreshSource() {
    if(!onRefreshSource||refreshingSource||refreshDisabled)return;
    setRefreshingSource(true);
    setRefreshSourceError('');
    try {
      await onRefreshSource();
      setOpenError(undefined);
      setAttempt(value=>value+1);
    } catch(cause) {
      if(isResourceMissing(cause)){
        setPreviewError('missing');
        setFailed(true);
        return;
      }
      const message=String(cause);
      setRefreshSourceError(message.includes('RESOURCE_LIMIT')
        ?t('本节资料容量已满，无法更新。','This lesson is at its resource limit.')
        :message.includes('LESSON_SAVE')
          ?t('保存失败，请重试。','Could not save. Try again.')
          :t('无法读取当前版本，请检查原文件是否仍在原位。','Could not read the current version. Check that the original still exists.'));
    } finally {setRefreshingSource(false);}
  }
  const mediaTime = () => Math.round((media.current?.currentTime ?? 0) * 1000);
  const kind = preview ? lessonPreviewKind(preview.mimeType) : undefined;
  const isMedia = kind === 'audio' || kind === 'video';
  const hasReadableTranscript=(isMedia || item.format==='audio' || item.format==='video') && !item.removed && (item.hasTranscript || item.positions?.some(part=>part.location.kind==='time') || item.segmentCount>0);
  const imageFrame=kind==='image' || (!preview && isLessonImageResource(item));
  const pendingClass=imageFrame?'notebook-image-frame':item.format==='pdf'||item.format==='web'||item.format==='video'?'notebook-preview-placeholder--large':'';
  const jumpTo=(milliseconds:number)=>{const target=media.current;if(!target)return;try{target.currentTime=Math.max(0,milliseconds/1000)}catch{/* The original may not support seeking. */}};
  const openTranscript=()=>{
    setFullTranscriptError(false);
    void resourceService.openTranscript(identity.projectId,item).catch(()=>setFullTranscriptError(true));
  };
  const isPDF = kind === 'pdf',
    isWeb = kind === 'web';
  useEffect(() => {
    if (!noteTools?.target) return;
    const {request, source} = noteTools.target;
    if (failed || (plain && !plain.text)) noteTools.onLocate(request, false);
    else if (kind === 'image') noteTools.onLocate(request, !source.quote && source.page === undefined && source.startMs === undefined);
  }, [failed, plain, kind, noteTools]);
  return (
    <div ref={readerRef} onFocusCapture={activate} className="notebook-resource-preview" data-expanded={!!expanded}>
      {!preview && !failed && (
        <div className={'notebook-preview-placeholder '+pendingClass}>
          {visited?<p className="notebook-loading" role="status"><LoaderCircle aria-hidden="true"/>
            {t('正在打开资料…', 'Opening resource…')}</p>:
            <button type="button" className="notebook-inline-action" onClick={activate}>{t('打开资料预览','Open resource preview')}</button>}
        </div>
      )}
      {preview && isPDF && previewError!=='missing' && (
        <LessonPDF key={preview.url} url={preview.url} {...{ language, onQuote, expanded, onExpand, noteTools }} onReadFailure={()=>onPreviewLoadFailure(false)} />
      )}
      {preview && isWeb && (
        <LessonWebPage
          url={preview.url}
          title={item.name}
          language={language}
          showOpenOriginal={false}
          annotations={webAnnotations}
          noteTools={noteTools}
          onQuote={onQuote}
          expanded={expanded}
          onExpand={onExpand}
        />
      )}
      {preview && kind === 'image' && previewError!=='missing' && (
        <div className="notebook-image-frame">
          {!failed?<img src={preview.url} alt={item.name} className="notebook-image" loading="lazy" decoding="async" onError={() => onPreviewLoadFailure()} />:
            <p className="notebook-muted" role="status">{t('图片无法预览','Could not display image')}</p>}
        </div>
      )}
      {preview && kind === 'video' && previewError!=='missing' && (
        <video
          ref={(el) => {
            media.current = el;
          }}
          src={preview.url}
          controls
          preload="metadata"
          onError={() => onPreviewLoadFailure()}
        />
      )}
      {preview && kind === 'audio' && previewError!=='missing' && (
        <audio
          ref={(el) => {
            media.current = el;
          }}
          src={preview.url}
          controls
          preload="metadata"
          onError={() => onPreviewLoadFailure()}
        />
      )}
      {plain && <>
        {plain.text ? <div className="notebook-reader-anchor">
          <pre className="notebook-plain" data-source-code={!/\.(txt|text|md|markdown|csv|tsv|srt|vtt)$/i.test(item.name)||undefined} ref={copy}>{plain.text}</pre>
          {noteTools && <TextNoteTools container={copy} pane={copy} {...{language, noteTools, onQuote}}/>}
        </div> :
          <p className="notebook-muted">{t('空文本文件','Empty text file')}</p>}
        {plain.truncated&&<p className="notebook-muted">{t('文件较大，此处仅预览前 4 MB。可打开原件查看完整内容。','This large file shows the first 4 MB. Open the original for the full content.')}</p>}
      </>}
      {isMedia && !failed && noteTools && <MediaNoteTools {...{media, noteTools, language}}/>}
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
      {previewError!=='changed'&&<div className="notebook-reader-originals">
        {plain?.text && (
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
      </div>}
      {previewError==='changed'&&<div className="notebook-source-refresh">
        <p role="status">{t('原文件已更新。可直接读取当前版本，已有笔记和问答会保留。','The original has changed. Update to the current version while keeping your notes and conversations.')}</p>
        {onRefreshSource&&<GameButton variant="secondary" leadingIcon={refreshingSource?<LoaderCircle className="notebook-refresh-spinner"/>:<RefreshCw/>}
          disabled={refreshingSource||refreshDisabled} onClick={()=>void refreshSource()}>{refreshingSource?t('正在更新…','Updating…'):t('更新并预览','Update and preview')}</GameButton>}
        {refreshSourceError&&<p role="alert" className="notebook-muted">{refreshSourceError}</p>}
      </div>}
      {previewError!=='changed'&&(openError || failed) && (
        <p className="notebook-muted" role="status">
          {openError==='missing'||previewError==='missing'
            ? resourceMessage('RESOURCE_MISSING',language)
            : openError||previewError==='source'
              ? t('暂时无法访问原件，请检查文件权限或重新添加资料。', 'Could not access the original. Check its permissions or add the resource again.')
            : previewError==='encoding'
              ? t('无法识别此文本的编码，请通过原件查看。','Could not recognize the text encoding. Open the original to view it.')
              : previewError==='unsupported'
                ? t('此文件格式暂不支持在小节中预览。可打开原件或重新添加支持的资料。','This file type cannot be previewed in the lesson. Open the original or add a supported file.')
              : previewError==='read'
                ? t('暂时无法读取文本，请重试或打开原件。','Could not read the text. Retry or open the original.')
                : t('此资料可通过原件查看。', 'Open the original to view this resource.')}
          {(!openError&&previewError==='read'||previewError==='missing'||openError==='missing')&&<button type="button" className="notebook-inline-action" onClick={()=>setAttempt(value=>value+1)}>{t('重试','Retry')}</button>}
        </p>
      )}
    </div>
  );
}
