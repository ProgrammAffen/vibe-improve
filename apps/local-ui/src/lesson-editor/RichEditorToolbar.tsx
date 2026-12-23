import {useState, type ReactNode} from 'react';
import {useEditorState, type Editor} from '@tiptap/react';
import {Bold, Italic, Strikethrough, Underline, List, ListOrdered, Quote, Code, Sigma, Undo2, Redo2, Link2, FileCode2, MessageCircle, Download} from 'lucide-react';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import GameSelect from '../components/GameSelect';
import GameButton from '../components/GameButton';
import Modal from '../components/Modal';
import {translate, type Language} from '../i18n';
import {openMathEditor} from './extensions';
import {prepareHTMLImport, safeLink} from './import-content';
import {selectedEditorText} from './RichEditor';
import './rich-editor.css';

export type RichEditorToolbarProps = {editor: Editor | null; language: Language; onQuote?: (text: string) => void; onInsertFormula?: () => void; onInsertCode?: () => void; className?: string};
type ToolbarAction = {id: string; label: string; icon: ReactNode; run: () => void; active?: boolean; unavailable?: boolean};
type SourceDraft = {editor: Editor; format: 'markdown' | 'html'; source: string; doc: ProseMirrorNode};
type LinkDraft = {editor: Editor; source: string; from: number; to: number; doc: ProseMirrorNode};

export function RichEditorToolbar({editor, language, onQuote, onInsertFormula, onInsertCode, className = ''}: RichEditorToolbarProps) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [source, setSource] = useState<SourceDraft | null>(null);
  const [link, setLink] = useState<LinkDraft | null>(null);
  const [error, setError] = useState('');
  const state = useEditorState({editor, selector: () => {
    // The state subscription follows transactions, but can initially hold the
    // previous editor's snapshot when the user changes text blocks. Derive
    // the first render from the current editor so tools enable on first focus.
    const instance = editor;
    if (!instance || instance.isDestroyed) return null;
    return {
      editable: instance.isEditable,
      heading: instance.isActive('heading', {level: 1}) ? '1' : instance.isActive('heading', {level: 2}) ? '2' : instance.isActive('heading', {level: 3}) ? '3' : 'paragraph',
      bold: instance.isActive('bold'), italic: instance.isActive('italic'), underline: instance.isActive('underline'), strike: instance.isActive('strike'),
      bullet: instance.isActive('bulletList'), ordered: instance.isActive('orderedList'), quote: instance.isActive('blockquote'), code: instance.isActive('codeBlock'),
      link: instance.isActive('link'), undo: instance.can().undo(), redo: instance.can().redo(), selection: selectedEditorText(instance),
    };
  }});
  const disabled = !state?.editable;
  const unavailable = (action: ToolbarAction) =>
    Boolean(action.unavailable || (disabled && !(action.id === 'formula' && onInsertFormula) && !(action.id === 'code' && onInsertCode)));
  function tool(action: ToolbarAction) {
    return <button key={action.id} type="button" title={action.label} aria-label={action.label} aria-pressed={action.active} disabled={unavailable(action)}
      className="lesson-rich-tool" onMouseDown={event => event.preventDefault()} onClick={action.run}>{action.icon}</button>;
  }
  function openSource() {
    if (!editor || editor.isDestroyed) return;
    setError(''); setSource({editor, format: 'markdown', source: editor.getMarkdown(), doc: editor.state.doc});
  }
  function applySource() {
    if (!source || source.editor.isDestroyed) return;
    if (!source.editor.state.doc.eq(source.doc)) {setError(t('内容已改变，请重新打开。', 'The content changed. Open this editor again.')); return;}
    try {
      if (source.format === 'markdown') source.editor.commands.setContent(source.source, {contentType: 'markdown'});
      else {
        const prepared = prepareHTMLImport(source.source, document);
        source.editor.commands.setContent(prepared.content ?? prepared.html!);
      }
      setSource(null); source.editor.commands.focus();
    } catch {setError(t('无法转换，原内容和输入均已保留。', 'Could not convert this content. Both the original and your input were retained.'));}
  }
  function saveLink() {
    if (!link || link.editor.isDestroyed) return;
    if (!link.editor.state.doc.eq(link.doc)) {setError(t('内容已改变，请重新选择文字。', 'The content changed. Select the text again.')); return;}
    const href = safeLink(link.source);
    if (link.source.trim() && !href) {setError(t('请输入 http 或 https 网址。', 'Enter an http or https URL.')); return;}
    const chain = link.editor.chain().focus().setTextSelection({from: link.from, to: link.to}).extendMarkRange('link');
    if (href) chain.setLink({href}).run(); else chain.unsetLink().run();
    setLink(null);
  }
  function downloadMarkdown() {
    if (!source) return;
    const url = URL.createObjectURL(new Blob([source.format === 'markdown' ? source.source : source.editor.getMarkdown()], {type: 'text/markdown;charset=utf-8'}));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'notes.md'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const formatting: ToolbarAction[] = [
    {id: 'bold', label: t('加粗', 'Bold'), icon: <Bold/>, run: () => editor?.chain().focus().toggleBold().run(), active: state?.bold},
    {id: 'italic', label: t('斜体', 'Italic'), icon: <Italic/>, run: () => editor?.chain().focus().toggleItalic().run(), active: state?.italic},
    {id: 'underline', label: t('下划线', 'Underline'), icon: <Underline/>, run: () => editor?.chain().focus().toggleUnderline().run(), active: state?.underline},
    {id: 'strike', label: t('删除线', 'Strikethrough'), icon: <Strikethrough/>, run: () => editor?.chain().focus().toggleStrike().run(), active: state?.strike},
  ];
  const blocks: ToolbarAction[] = [
    {id: 'bullet', label: t('无序列表', 'Bullet list'), icon: <List/>, run: () => editor?.chain().focus().toggleBulletList().run(), active: state?.bullet},
    {id: 'ordered', label: t('有序列表', 'Numbered list'), icon: <ListOrdered/>, run: () => editor?.chain().focus().toggleOrderedList().run(), active: state?.ordered},
    {id: 'quote', label: t('引用', 'Blockquote'), icon: <Quote/>, run: () => editor?.chain().focus().toggleBlockquote().run(), active: state?.quote},
    {id: 'code', label: t('代码块', 'Code block'), icon: <Code/>, run: () => {
      if (onInsertCode && !state?.code) onInsertCode();
      else editor?.chain().focus().toggleCodeBlock().run();
    }, active: state?.code},
  ];
  const insert: ToolbarAction[] = [
    {id: 'link', label: t('添加链接', 'Add link'), icon: <Link2/>, active: state?.link, run: () => {if (editor) {setError(''); setLink({editor, source: editor.getAttributes('link').href ?? '', from: editor.state.selection.from, to: editor.state.selection.to, doc: editor.state.doc});}}},
    {id: 'formula', label: t('公式', 'Formula'), icon: <Sigma/>, run: onInsertFormula ?? (() => {if (editor) openMathEditor(editor);})},
    {id: 'source', label: t('Markdown 与 HTML', 'Markdown and HTML'), icon: <FileCode2/>, run: openSource},
  ];
  const history: ToolbarAction[] = [
    {id: 'undo', label: t('撤销', 'Undo'), icon: <Undo2/>, run: () => editor?.chain().focus().undo().run(), unavailable: !state?.undo},
    {id: 'redo', label: t('重做', 'Redo'), icon: <Redo2/>, run: () => editor?.chain().focus().redo().run(), unavailable: !state?.redo},
  ];
  const conversation: ToolbarAction[] = onQuote ? [{id: 'ask', label: t('针对所选内容提问', 'Ask about selection'), icon: <MessageCircle/>, run: () => {if (state?.selection) onQuote(state.selection);}, unavailable: !state?.selection}] : [];
  const moreActions = [...formatting, ...blocks, ...insert, ...history, ...conversation];
  return <>
    <div className={`lesson-rich-toolbar ${className}`} role="toolbar" aria-label={t('文字工具栏', 'Text toolbar')}>
      <GameSelect value={state?.heading ?? 'paragraph'} valueLabel={language === 'en' && state && state.heading !== 'paragraph' ? 'H' + state.heading : undefined}
        options={[{value: 'paragraph', label: t('正文', 'Text')}, {value: '1', label: t('标题 1', 'Heading 1')}, {value: '2', label: t('标题 2', 'Heading 2')}, {value: '3', label: t('标题 3', 'Heading 3')}]}
        disabled={disabled} aria-label={t('段落格式', 'Paragraph format')} className="lesson-rich-heading" onChange={value => {if (value === 'paragraph') editor?.chain().focus().setParagraph().run(); else editor?.chain().focus().setHeading({level: Number(value) as 1 | 2 | 3}).run();}}/>
      <span className="lesson-rich-tool-group lesson-rich-formatting">{formatting.map(tool)}</span>
      <span className="lesson-rich-tool-group lesson-rich-overflowable">{blocks.map(tool)}</span>
      <span className="lesson-rich-tool-group lesson-rich-overflowable lesson-rich-insert">{insert.map(tool)}</span>
      <span className="lesson-rich-tool-group lesson-rich-overflowable">{history.map(tool)}</span>
      {onQuote && <span className="lesson-rich-conversation lesson-rich-overflowable">{conversation.map(tool)}</span>}
      <GameSelect className="lesson-rich-more" disabled={disabled && !onInsertFormula && !onInsertCode} value="" valueLabel={t('更多', 'More')} aria-label={t('更多文字工具', 'More text tools')}
        options={moreActions.map(action => ({value: action.id, label: action.label + (action.active ? t('（已应用）', ' (active)') : ''), disabled: unavailable(action)}))}
        onChange={value => {const action = moreActions.find(item => item.id === value); if (action && !unavailable(action)) action.run();}}/>
    </div>
    {source && <Modal title={t('编辑源码', 'Edit source')} closeLabel={t('关闭', 'Close')} className="lesson-rich-dialog" explicitClose onClose={() => setSource(null)}>
      <GameSelect value={source.format} aria-label={t('内容格式', 'Content format')} options={[{value: 'markdown', label: 'Markdown'}, {value: 'html', label: 'HTML'}]} onChange={format => {
        if (format === source.format) return;
        // Switching the view must not overwrite edits in the current source field.
        if (source.source !== (source.format === 'markdown' ? source.editor.getMarkdown() : source.editor.getHTML())) {setError(t('请先应用当前修改，或关闭后重新打开。', 'Apply your edits first, or close and reopen this dialog.')); return;}
        setError(''); setSource({...source, format: format as 'markdown' | 'html', source: format === 'markdown' ? source.editor.getMarkdown() : source.editor.getHTML()});
      }}/>
      <textarea name="rich-source" autoComplete="off" className="lesson-rich-source" spellCheck={false} aria-label={source.format} value={source.source} onChange={event => {setError(''); setSource({...source, source: event.target.value});}} onKeyDown={event => event.stopPropagation()}/>
      <p className="lesson-rich-form-error" role="status">{error}</p>
      <div className="lesson-rich-dialog-actions"><GameButton variant="secondary" leadingIcon={<Download/>} onClick={downloadMarkdown}>{t('导出 Markdown', 'Export Markdown')}</GameButton><GameButton onClick={applySource}>{t('应用', 'Apply')}</GameButton></div>
    </Modal>}
    {link && <Modal title={t('链接', 'Link')} closeLabel={t('关闭', 'Close')} className="lesson-rich-dialog" explicitClose onClose={() => setLink(null)}>
      <label className="lesson-rich-field"><span>{t('网址', 'URL')}</span><input type="url" name="link-url" autoComplete="url" value={link.source} onChange={event => {setError(''); setLink({...link, source: event.target.value});}} placeholder="https://" onKeyDown={event => {event.stopPropagation(); if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {event.preventDefault(); saveLink();}}}/></label>
      <p className="lesson-rich-form-error" role="status">{error}</p>
      <div className="lesson-rich-dialog-actions"><GameButton variant="secondary" onClick={() => setLink(null)}>{t('取消', 'Cancel')}</GameButton><GameButton onClick={saveLink}>{t('保存', 'Save')}</GameButton></div>
    </Modal>}
  </>;
}

export default RichEditorToolbar;
