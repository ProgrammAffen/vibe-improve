import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Quote, StickyNote, ZoomIn, ZoomOut } from 'lucide-react';
import {
  getDocument,
  GlobalWorkerOptions,
  TextLayer,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import 'pdfjs-dist/web/pdf_viewer.css';
import { translate, type Language } from '../i18n';
import type { LessonNoteTools, LessonSource } from './types';
import TextNoteTools from './TextNoteTools';
import { selectedSource } from './note-range';
import { ReaderSizeButton, selectedText, type ReaderFocusProps } from './LessonReaderTools';
import './lesson-readers.css';

GlobalWorkerOptions.workerSrc = pdfWorker;
const zoomSteps = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export default function LessonPDF({
  url,
  language,
  onQuote,
  noteTools,
  expanded,
  onExpand,
  onReadFailure,
}: ReaderFocusProps & {
  url: string;
  language: Language;
  onQuote: (source: LessonSource) => void;
  noteTools?: LessonNoteTools;
  onReadFailure?: () => void;
}) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [pdf, setPDF] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1),
    [field, setField] = useState('1');
  const [zoom, setZoom] = useState(2),
    [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  const readFailure=useRef(onReadFailure);
  readFailure.current=onReadFailure;
  const [readyPage, setReadyPage] = useState(0);
  const pane = useRef<HTMLDivElement>(null),
    sheet = useRef<HTMLDivElement>(null);
  const lastQuote = useRef(''),
    renderedPage = useRef(0);

  useEffect(() => {
    const task = getDocument({
      url,
      useSystemFonts: true,
      cMapPacked: true,
      cMapUrl: import.meta.env.BASE_URL + 'pdfjs/cmaps/',
      standardFontDataUrl: import.meta.env.BASE_URL + 'pdfjs/standard_fonts/',
      wasmUrl: import.meta.env.BASE_URL + 'pdfjs/wasm/',
      iccUrl: import.meta.env.BASE_URL + 'pdfjs/iccs/',
    });
    let active = true;
    task.promise.then(
      (value) => {
        if (active) setPDF(value);
      },
      () => {
        if (active) {setFailed(true);readFailure.current?.();}
      },
    );
    return () => {
      active = false;
      void task.destroy().catch(() => {});
    };
  }, [url]);

  useEffect(() => {
    const element = pane.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      setWidth(Math.max(0, element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const scroll = pane.current,
      paper = sheet.current;
    if (!pdf || !scroll || !paper || width <= 0) return;
    setReadyPage(0);
    let active = true,
      paint: RenderTask | undefined,
      overlay: TextLayer | undefined;
    async function draw(doc: PDFDocumentProxy, scroll: HTMLDivElement, paper: HTMLDivElement) {
      const source = await doc.getPage(page);
      if (!active) return;
      const initial = source.getViewport({ scale: 1 });
      const view = source.getViewport({ scale: (width / initial.width) * zoomSteps[zoom] });
      // Keep very large pages within WebKit's bitmap limits. The selectable layer remains at CSS resolution.
      const ratio = Math.min(
        Math.max(window.devicePixelRatio || 1, 1),
        3,
        8192 / view.width,
        8192 / view.height,
        Math.sqrt(16_000_000 / (view.width * view.height)),
      );
      const canvas = document.createElement('canvas'),
        layer = document.createElement('div');
      canvas.setAttribute('aria-hidden', 'true');
      layer.className = 'textLayer';
      canvas.width = Math.max(1, Math.round(view.width * ratio));
      canvas.height = Math.max(1, Math.round(view.height * ratio));
      const atSamePage = renderedPage.current === page;
      const top = atSamePage && paper.clientHeight ? scroll.scrollTop / paper.clientHeight : 0;
      const left = atSamePage && paper.clientWidth ? scroll.scrollLeft / paper.clientWidth : 0;
      paper.style.width = view.width + 'px';
      paper.style.height = view.height + 'px';
      paper.style.setProperty('--total-scale-factor', String(view.scale * source.userUnit));
      paper.replaceChildren(canvas, layer);
      scroll.scrollTop = top * view.height;
      scroll.scrollLeft = left * view.width;
      paper.dataset.page = String(page);
      renderedPage.current = page;
      setFailed(false);
      paint = source.render({
        canvas,
        viewport: view,
        transform: [canvas.width / view.width, 0, 0, canvas.height / view.height, 0, 0],
      });
      overlay = new TextLayer({ textContentSource: source.streamTextContent(), container: layer, viewport: view });
      await Promise.all([paint.promise, overlay.render().catch(() => {})]);
      if (active) setReadyPage(page);
    }
    void draw(pdf, scroll, paper).catch(() => {
      if (active) {setFailed(true);readFailure.current?.();}
    });
    return () => {
      active = false;
      paint?.cancel();
      overlay?.cancel();
    };
  }, [pdf, page, width, zoom]);

  function changePage(next: number) {
    if (!pdf || !Number.isInteger(next) || next < 1 || next > pdf.numPages) {
      setField(String(page));
      return;
    }
    lastQuote.current = '';
    if (next !== page) setFailed(false);
    setPage(next);
    setField(String(next));
  }
  useEffect(() => {
    if (!noteTools?.target) return;
    const {request, source} = noteTools.target;
    const next = source.page;
    if (pdf && next && next !== page && Number.isInteger(next) && next <= pdf.numPages && next > 0) {
      changePage(next);
    } else if (failed || (pdf && next !== page)) {
      noteTools.onLocate(request, !failed && next === undefined && !source.quote);
    }
  }, [noteTools, page, pdf, failed]);
  function rememberSelection() {
    lastQuote.current = selectedText(sheet.current);
  }
  const bindSource = noteTools?.bindSource;
  const pageSource = useCallback(() => {
    if (failed || readyPage !== page || !sheet.current) return;
    return {page, quote: '', ...selectedSource(sheet.current)};
  }, [failed, page, readyPage]);
  useEffect(() => {
    bindSource?.(pageSource);
    return () => bindSource?.(undefined);
  }, [bindSource, pageSource]);
  return (
    <div className="notebook-pdf notebook-reader-pdf" data-expanded={!!expanded}>
      <div className="notebook-source-tools notebook-reader-tools">
        <div className="notebook-reader-group">
          <button
            type="button"
            aria-label={t('上一页', 'Previous page')}
            disabled={!pdf || page <= 1}
            onClick={() => changePage(page - 1)}
          >
            <ArrowLeft />
          </button>
          <label>
            <input
              name="pdf-page" autoComplete="off"
              aria-label={t('PDF 页码', 'PDF page')}
              type="text"
              inputMode="numeric"
              disabled={!pdf}
              value={field}
              onChange={(e) => setField(e.target.value)}
              onBlur={() => changePage(Number(field))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />{' '}
            / {pdf?.numPages ?? '…'}
          </label>
          <button
            type="button"
            aria-label={t('下一页', 'Next page')}
            disabled={!pdf || page >= pdf.numPages}
            onClick={() => changePage(page + 1)}
          >
            <ArrowRight />
          </button>
        </div>
        <div className="notebook-reader-group">
          <button
            type="button"
            disabled={!pdf || zoom === 0}
            aria-label={t('缩小', 'Zoom out')}
            onClick={() => setZoom((i) => Math.max(i - 1, 0))}
          >
            <ZoomOut />
          </button>
          <button type="button" disabled={!pdf} title={t('适应宽度', 'Fit width')} onClick={() => setZoom(2)}>
            {zoom === 2 ? t('适应宽度', 'Fit width') : Math.round(zoomSteps[zoom] * 100) + '%'}
          </button>
          <button
            type="button"
            disabled={!pdf || zoom === zoomSteps.length - 1}
            aria-label={t('放大', 'Zoom in')}
            onClick={() => setZoom((i) => Math.min(i + 1, zoomSteps.length - 1))}
          >
            <ZoomIn />
          </button>
        </div>
        <button
          type="button"
          disabled={!pdf || failed || readyPage !== page}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onQuote({ page, quote: selectedText(sheet.current) || lastQuote.current })}
        >
          <Quote />
          {t('引用本页', 'Quote page')}
        </button>
        {noteTools && <button type="button" className="notebook-page-note"
          disabled={!pdf || failed || readyPage !== page}
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            const source = pageSource();
            if (source) noteTools.onCreate(source);
          }}>
          <StickyNote aria-hidden="true"/>
          {t('记本页', 'Page note')}
        </button>}
        <ReaderSizeButton {...{ language, expanded, onExpand }} />
      </div>
      {failed && (
        <p role="alert">
          {t(
            '无法预览此页，可打开原件继续阅读。',
            'This page could not be displayed. Open the original to continue reading.',
          )}
        </p>
      )}
      {!pdf && !failed && (
        <p className="notebook-loading" role="status">
          {t('正在打开 PDF…', 'Opening PDF…')}
        </p>
      )}
      <div className="notebook-reader-anchor">
        <div className="notebook-pdf-scroll" ref={pane} onPointerUp={rememberSelection} onKeyUp={rememberSelection}>
          <div className="notebook-pdf-page" hidden={failed} ref={sheet} />
        </div>
        {noteTools && !failed && readyPage === page &&
          <TextNoteTools container={sheet} {...{pane, page, language, noteTools, onQuote}}/>}
      </div>
    </div>
  );
}
