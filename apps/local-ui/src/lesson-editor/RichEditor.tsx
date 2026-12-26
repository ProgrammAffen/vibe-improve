import {forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {EditorContent, ReactNodeViewRenderer, useEditor, type Editor} from '@tiptap/react';
import type {JSONContent} from '@tiptap/core';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import FormulaDialog from './FormulaDialog';
import CodeBlockView, {CodeBlockContext} from './CodeBlockView';
import {handleMermaidDelete} from './code-block';
import {translate, type Language} from '../i18n';
import {createRichExtensions, MATH_EDITOR_EVENT, type MathRequest} from './extensions';
import {prepareHTMLImport, safeLink} from './import-content';
import {editorDocument} from './editor-json';
import {createRichEditorIme} from './ime';
import 'katex/dist/katex.min.css';
import './rich-editor.css';

export type RichEditorHandle = {
  focus: () => void;
  getEditor: () => Editor | null;
  insertMath: (latex: string, display?: boolean) => boolean;
  getMarkdown: () => string;
  importMarkdown: (source: string, replace?: boolean) => boolean;
  importHTML: (source: string, replace?: boolean) => boolean;
};

export type RichEditorProps = {
  value: JSONContent;
  onChange?: (value: JSONContent) => void;
  language: Language;
  readOnly?: boolean;
  onReady?: (editor: Editor | null) => void;
  onFocus?: (editor: Editor) => void;
  onQuote?: (text: string) => void;
  label?: string;
  className?: string;
};

type MathDraft = MathRequest & {doc: ProseMirrorNode; from: number; to: number};

export function selectedEditorText(editor: Editor) {
  const {from, to} = editor.state.selection;
  return editor.state.doc.textBetween(from, to, '\n', node => node.attrs.latex ? `$${node.attrs.latex}$` : '').trim();
}

export const RichEditor = forwardRef<RichEditorHandle, RichEditorProps>(function RichEditor(
  {value, onChange, language, readOnly = false, onReady, onFocus, onQuote, label, className = ''}, ref,
) {
  const callbacks = useRef({onChange, onReady, onFocus, language});
  callbacks.current = {onChange, onReady, onFocus, language};
  const extensions = useMemo(() => createRichExtensions(ReactNodeViewRenderer(CodeBlockView, {contentDOMElementTag: 'code'})), []);
  const codeContext = useMemo(() => ({language, readOnly}), [language, readOnly]);
  const ime = useMemo(createRichEditorIme, []);
  const currentEditor = useRef<Editor | null>(null);
  const [notice, setNotice] = useState('');
  const [selection, setSelection] = useState('');
  const [draft, setDraft] = useState<MathDraft | null>(null);
  const t = (zh: string, en: string) => translate(language, zh, en);

  const editor = useEditor({
    extensions,
    content: value,
    editable: !readOnly,
    immediatelyRender: true,
    editorProps: {
      attributes: {class: 'lesson-rich-content', role: 'textbox', 'aria-multiline': 'true'},
      handleDOMEvents: {
        ...ime,
        click(view, event) {
          const projects = window.vibeNative?.projects;
          if (!projects || !view.editable || !event.isTrusted || event.button !== 0 || !event.metaKey) return false;
          const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
          if (!link || !view.dom.contains(link)) return false;
          const url = safeLink(link.getAttribute('href') ?? '');
          if (!url) return false;
          event.preventDefault();
          void projects.request('browser.open', {url}).catch(() => {
            setNotice(translate(callbacks.current.language, '无法在内置浏览器打开此链接。', 'Could not open this link in the in-app browser.'));
          });
          return true;
        },
      },
      handleKeyDown(view, event) {
        const instance = currentEditor.current;
        return !!instance && !view.composing && handleMermaidDelete(instance, event);
      },
      handlePaste(_view, event) {
        const instance = currentEditor.current;
        // Let ProseMirror's code handler paste literal text, including tabs,
        // HTML and newlines, even when the clipboard also offers rich HTML.
        if (!instance?.isEditable || instance.isActive('codeBlock')) return false;
        const text = event.clipboardData?.getData('text/plain');
        if (text && /^(`{3,}|~{3,})[^\n]*\n[\s\S]*\n\1\s*$/.test(text)) {
          event.preventDefault();
          instance.commands.insertContent(text, {contentType: 'markdown'});
          return true;
        }
        const html = event.clipboardData?.getData('text/html');
        if (!html) return false;
        const prepared = prepareHTMLImport(html, document);
        if (prepared.preservedSource) {
          event.preventDefault();
          instance.commands.insertContent(prepared.content!.content!);
          setNotice(translate(callbacks.current.language, '无法显示的 HTML 已作为源码保留。', 'Unsupported HTML was kept as editable source.'));
          return true;
        }
        event.preventDefault();
        instance.commands.insertContent(prepared.html!, {contentType: 'html'});
        return true;
      },
    },
    onUpdate({editor: instance}) {callbacks.current.onChange?.(editorDocument(instance));},
    onFocus({editor: instance}) {callbacks.current.onFocus?.(instance);},
    onSelectionUpdate({editor: instance}) {setSelection(selectedEditorText(instance));},
  });
  currentEditor.current = editor;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(!readOnly, false);
    editor.setOptions({editorProps: {...editor.options.editorProps, attributes: {...editor.options.editorProps.attributes as Record<string, string>, 'aria-label': label ?? t('文字与笔记', 'Text and notes'), 'aria-readonly': String(readOnly)}}});
  }, [editor, readOnly, label, language]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || JSON.stringify(value) === JSON.stringify(editor.getJSON())) return;
    // Workspace snapshots (including a split at a newly inserted material) have their own undo history.
    try {editor.chain().setMeta('addToHistory', false).setContent(value, {emitUpdate: false, errorOnInvalidContent: true}).run();}
    catch {setNotice(t('内容格式无法显示，已保留当前内容。', 'This content format cannot be displayed. The current content was retained.'));}
  }, [editor, value]);

  useEffect(() => {
    if (!editor) return;
    const surface = editor.view.dom;
    const editMath = (event: Event) => {
      if (!editor.isEditable) return;
      const request = (event as CustomEvent<MathRequest>).detail;
      setDraft({...request, doc: editor.state.doc, from: editor.state.selection.from, to: editor.state.selection.to});
    };
    surface.addEventListener(MATH_EDITOR_EVENT, editMath);
    // Consumers may immediately request the formula dialog on a new text segment.
    callbacks.current.onReady?.(editor);
    return () => {surface.removeEventListener(MATH_EDITOR_EVENT, editMath); callbacks.current.onReady?.(null);};
  }, [editor]);

  useImperativeHandle(ref, () => ({
    focus() {if (editor && !editor.isDestroyed) editor.commands.focus();},
    getEditor() {return editor;},
    insertMath(latex, block = false) {
      return !!editor?.isEditable && !!latex.trim() && editor.chain().focus().insertContent({type: block ? 'blockMath' : 'inlineMath', attrs: {latex}}).run();
    },
    getMarkdown() {return editor?.getMarkdown() ?? '';},
    importMarkdown(source, replace = false) {
      if (!editor?.isEditable) return false;
      return replace ? editor.commands.setContent(source, {contentType: 'markdown'}) : editor.chain().focus().insertContent(source, {contentType: 'markdown'}).run();
    },
    importHTML(source, replace = false) {
      if (!editor?.isEditable) return false;
      const prepared = prepareHTMLImport(source, document);
      const content = prepared.content ?? prepared.html!;
      const result = replace ? editor.commands.setContent(content) : editor.chain().focus().insertContent(typeof content === 'string' ? content : content.content!).run();
      if (prepared.preservedSource) setNotice(t('无法显示的 HTML 已作为源码保留。', 'Unsupported HTML was kept as editable source.'));
      return result;
    },
  }), [editor, language]);

  function saveMath(formula: string, display: boolean) {
    if (!editor?.isEditable || !draft || !editor.state.doc.eq(draft.doc)) return t('内容已改变，请关闭后重新选择公式。', 'The content changed. Close this dialog and select the formula again.');
    const type = display ? 'blockMath' : 'inlineMath';
    if (draft.position !== undefined) {
      const previous = editor.state.doc.nodeAt(draft.position);
      if (!previous || !['inlineMath', 'blockMath'].includes(previous.type.name) || previous.attrs.latex !== draft.latex) return t('公式位置已改变，请重新选择。', 'The formula moved. Select it again.');
      if (previous.type.name === type) editor.commands.command(({tr}) => {tr.setNodeMarkup(draft.position!, undefined, {...previous.attrs, latex: formula}); return true;});
      else editor.commands.insertContentAt({from: draft.position, to: draft.position + previous.nodeSize}, {type, attrs: {latex: formula}});
    } else editor.commands.insertContentAt({from: draft.from, to: draft.to}, {type, attrs: {latex: formula}});
    setDraft(null);
    editor.commands.focus();
  }

  return <div className={`lesson-rich-editor ${readOnly ? 'lesson-rich-editor--readonly' : ''} ${className}`}>
    <CodeBlockContext.Provider value={codeContext}><EditorContent editor={editor}/></CodeBlockContext.Provider>
    {!readOnly && selection && onQuote && <button type="button" className="lesson-rich-quote" onMouseDown={event => event.preventDefault()} onClick={() => onQuote(selection)}>{t('针对所选内容提问', 'Ask about selection')}</button>}
    {notice && <div className="lesson-rich-notice" role="status">{notice}<button type="button" onClick={() => setNotice('')} aria-label={t('关闭提示', 'Dismiss notice')}>×</button></div>}
    {draft && <FormulaDialog draft={draft} language={language} onClose={() => setDraft(null)} onSave={saveMath}/>}
  </div>;
});

export default RichEditor;
