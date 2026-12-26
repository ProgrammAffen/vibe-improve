import {useId, useMemo, useRef, useState} from 'react';
import {AlignCenter, AlignLeft, Check, CodeXml, Eye, TriangleAlert} from 'lucide-react';
import katex from 'katex';
import GameButton from '../components/GameButton';
import Modal from '../components/Modal';
import {translate, type Language} from '../i18n';
import type {MathRequest} from './extensions';
import {formulaInsertion, formulaTemplates} from './formula-templates';
import './formula-dialog.css';

type Props = {
  draft: MathRequest;
  language: Language;
  onClose: () => void;
  onSave: (latex: string, display: boolean) => string | undefined;
};
const example = 'E = m \\cdot c^2';
const symbols = formulaTemplates.map(template => ({
  ...template, html: katex.renderToString(template.symbol, {output: 'html', trust: false}),
}));

export default function FormulaDialog({draft, language, onClose, onSave}: Props) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [latex, setLatex] = useState(draft.latex);
  const [display, setDisplay] = useState(draft.display);
  const [saveError, setSaveError] = useState('');
  const editing = draft.position !== undefined;
  const empty = !latex.trim();
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex.trim() ? latex : example, {
        displayMode: display, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 1000,
      });
    } catch {return null;}
  }, [latex, display]);
  const error = saveError || (html === null
    ? t('无法预览，请检查命令和括号，或先保留源码。', 'Check commands and braces to preview, or keep the source for later.')
    : '');
  function insert(template: typeof symbols[number]) {
    const input = field.current;
    if (!input) return;
    const start = input.selectionStart;
    const insertion = formulaInsertion(template, input.value.slice(start, input.selectionEnd), input.value.slice(0, start));
    input.setRangeText(insertion.text);
    input.focus({preventScroll: true});
    input.setSelectionRange(start + insertion.start, start + insertion.end);
    setLatex(input.value);
  }
  function save() {
    if (!empty) setSaveError(onSave(latex, display) ?? '');
  }

  return <Modal className="lesson-rich-dialog lesson-formula" explicitClose dismissOnEscape
    title={editing ? t('编辑公式', 'Edit formula') : t('插入公式', 'Insert formula')}
    closeLabel={t('关闭', 'Close')} onClose={onClose}>
    <div className="lesson-formula-body">
      <div className="lesson-formula-bar">
        <label htmlFor={id}><CodeXml aria-hidden="true"/>LaTeX</label>
        <div className="lesson-formula-layout" role="radiogroup" aria-label={t('公式形式', 'Formula layout')}>
          {[false, true].map(block => <label key={String(block)}>
            <input type="radio" name={id + '-layout'} checked={block === display} onChange={() => setDisplay(block)}/>
            <span>{block ? <AlignCenter aria-hidden="true"/> : <AlignLeft aria-hidden="true"/>}
              {block ? t('独立公式', 'Display') : t('行内公式', 'Inline')}</span>
          </label>)}
        </div>
      </div>
      <div className="lesson-formula-source">
        <div role="group" aria-label={t('常用公式符号', 'Common math symbols')} className="lesson-formula-symbols">
          {symbols.map(template => <button key={template.symbol} type="button" title={t(...template.name)}
            aria-label={t(...template.name)} onMouseDown={event => event.preventDefault()} onClick={() => insert(template)}>
            <span aria-hidden="true" dangerouslySetInnerHTML={{__html: template.html}}/>
          </button>)}
        </div>
        <textarea id={id} ref={field} data-modal-autofocus="true" name="latex-formula" dir="ltr"
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          value={latex} placeholder={t('输入 LaTeX，或点击上方符号', 'Type LaTeX or choose a symbol above')}
          aria-invalid={html === null} aria-describedby={error ? id + '-error' : undefined}
          onChange={event => setLatex(event.target.value)} onKeyDown={event => {
            event.stopPropagation();
            if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              save();
            }
          }}/>
      </div>
      <div className="lesson-formula-bar">
        <span id={id + '-preview'}><Eye aria-hidden="true"/>{empty ? t('示例预览', 'Example preview') : t('实时预览', 'Live preview')}</span>
        {empty && <button type="button" className="lesson-formula-example" onClick={() => {
          setLatex(example);
          field.current?.focus();
        }}>{t('使用示例', 'Use example')}</button>}
      </div>
      <div className="lesson-rich-math-preview" role="region" aria-labelledby={id + '-preview'} tabIndex={0} dir="ltr">
        {html && !error && <span dangerouslySetInnerHTML={{__html: html}}/>}
        <span role="status" className="lesson-formula-error" id={id + '-error'}>
          {error && <><TriangleAlert aria-hidden="true"/>{error}</>}
        </span>
      </div>
    </div>
    <div className="lesson-rich-dialog-actions">
      <span className="lesson-formula-shortcut"><kbd>{navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'}</kbd><kbd>Enter</kbd></span>
      <GameButton variant="secondary" onClick={onClose}>{t('取消', 'Cancel')}</GameButton>
      <GameButton leadingIcon={<Check/>} onClick={save} disabled={empty} aria-keyshortcuts="Meta+Enter Control+Enter">
        {html === null ? t('保留源码', 'Keep source') : editing ? t('保存公式', 'Save formula') : t('插入公式', 'Insert formula')}
      </GameButton>
    </div>
  </Modal>;
}
