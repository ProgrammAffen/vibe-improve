import {useLayoutEffect, useRef, useState} from 'react';
import {Minus, Plus, Search} from 'lucide-react';
import GameSelect from '../components/GameSelect';
import {translate, type Language} from '../i18n';
import {diagramCenter, diagramImageSize, diagramZoomSteps, type DiagramScale, type DiagramSize} from './mermaid-preview';

type DiagramZoomProps = {language: Language; url: string; size?: DiagramSize; alt: string; onError: () => void};

export default function DiagramZoom({language, url, size: drawingSize, alt, onError}: DiagramZoomProps) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [fallback, setFallback] = useState({width: 0, height: 0});
  const size = drawingSize ?? fallback;
  const [scale, setScale] = useState<DiagramScale>('original');
  const viewport = useRef<HTMLDivElement>(null);
  const center = useRef({x: 0.5, y: 0.5});
  const fit = t('适应窗口', 'Fit diagram');
  const label = t('图表缩放比例', 'Diagram zoom');
  const manual = typeof scale === 'number';
  const index = manual ? diagramZoomSteps.indexOf(scale) : -1;
  const quickAction = manual ? fit : t('放大图表', 'Enlarge diagram');
  const selection = scale === 'original' ? '100' : String(scale);

  function zoom(next: DiagramScale) {
    const area = viewport.current;
    if (area) center.current = {
      x: diagramCenter(area.scrollLeft, area.clientWidth, area.scrollWidth),
      y: diagramCenter(area.scrollTop, area.clientHeight, area.scrollHeight),
    };
    setScale(next);
  }

  function stepZoom(button: HTMLButtonElement, step: -1 | 1) {
    // WebKit doesn't always focus a clicked button. Keep keys on this chart.
    button.focus({preventScroll: true});
    zoom(diagramZoomSteps[index + step]);
  }

  useLayoutEffect(() => {
    const area = viewport.current;
    if (!area || scale === 'original') return;
    area.scrollLeft = area.scrollWidth * center.current.x - area.clientWidth / 2;
    area.scrollTop = area.scrollHeight * center.current.y - area.clientHeight / 2;
  }, [scale]);

  return <>
    {/* The unscaled SVG sizes the frame. Only the drawing inside it responds to zoom. */}
    {size.width > 0 && <div aria-hidden="true" className="lesson-diagram-size" style={size}/>}
    <div className="lesson-diagram-viewport" ref={viewport}>
      <button type="button" className="lesson-code-zoom" aria-pressed={manual}
        aria-label={quickAction} title={quickAction} onClick={() => zoom(manual ? 'fit' : 150)}
        style={diagramImageSize(size, scale)}>
        <img alt={alt} draggable={false} src={url} onError={onError} onLoad={drawingSize ? undefined : ({currentTarget}) =>
          setFallback({width: currentTarget.naturalWidth, height: currentTarget.naturalHeight})}/>
      </button>
    </div>
    {size.width > 0 && <div className="lesson-diagram-controls" data-compact={!manual}>
      {manual && <button type="button" disabled={index === 0} aria-label={t('缩小一级', 'Zoom out')}
        title={t('缩小一级', 'Zoom out')} onClick={event => stepZoom(event.currentTarget, -1)}><Minus/></button>}
      <GameSelect value={selection} leadingIcon={<Search/>} minMenuWidth={136}
        aria-label={label} title={label + ' · ' + (scale === 'fit' ? fit : selection + '%')}
        options={[{value: 'fit', label: fit}, ...diagramZoomSteps.map(step => ({value: String(step), label: step + '%'}))]}
        onChange={value => zoom(value === 'fit' ? 'fit' : Number(value))}/>
      {manual && <button type="button" disabled={index === diagramZoomSteps.length - 1} aria-label={t('放大一级', 'Zoom in')}
        title={t('放大一级', 'Zoom in')} onClick={event => stepZoom(event.currentTarget, 1)}><Plus/></button>}
    </div>}
  </>;
}
