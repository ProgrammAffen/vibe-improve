import {createContext, useContext, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent} from 'react';
import {NodeViewContent, NodeViewWrapper, type NodeViewProps} from '@tiptap/react';
import {Check, ChevronDown, ChevronUp, CodeXml, Copy, Workflow} from 'lucide-react';
import GameSelect from '../components/GameSelect';
import {translate, type Language} from '../i18n';
import {handleMermaidDelete, type CodeView} from './code-block';
import {renderDiagram} from './mermaid-preview';
import DiagramZoom from './DiagramZoom';
import './lesson-code.css';

export const CodeBlockContext = createContext<{language: Language; readOnly: boolean}>({language: 'zh-CN', readOnly: true});

const languages = [
  'Mermaid', 'Bash', 'C', 'C++', 'C#', 'CSS', 'Dart', 'Diff', 'Docker', 'ECharts-JSON', 'Flow',
  'GLSL', 'Go', 'GraphQL', 'HTML', 'Java', 'JavaScript', 'JSON', 'JSX', 'Kotlin', 'LaTeX', 'Lua',
  'Markdown', 'MATLAB', 'Objective-C', 'PHP', 'PowerShell', 'Python', 'R', 'Ruby', 'Rust', 'Scala',
  'Shell', 'SQL', 'Swift', 'TOML', 'TSX', 'TypeScript', 'Vue', 'XML', 'YAML',
].map(label => ({label, value: label.toLowerCase()}));
const aliases: Record<string, string> = {cpp: 'c++', csharp: 'c#', js: 'javascript', py: 'python', ts: 'typescript', sh: 'shell', yml: 'yaml', md: 'markdown'};

function diagramTemplates(language: Language) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  return [
    {value: 'flow', label: t('流程图', 'Flowchart'),
      source: t('flowchart LR\n  A[开始] --> B[学习]\n  B --> C[完成]', 'flowchart LR\n  A[Start] --> B[Study]\n  B --> C[Finish]')},
    {value: 'branch', label: t('条件分支', 'Decision'),
      source: t('flowchart TD\n  A[学习] --> B{已掌握？}\n  B -->|是| C[下一节]\n  B -->|否| D[复习]\n  D --> A',
        'flowchart TD\n  A[Study] --> B{Mastered?}\n  B -->|Yes| C[Next lesson]\n  B -->|No| D[Review]\n  D --> A')},
    {value: 'sequence', label: t('时序图', 'Sequence diagram'),
      source: t('sequenceDiagram\n  学员->>助手: 提问\n  助手-->>学员: 解答', 'sequenceDiagram\n  Learner->>Assistant: Ask\n  Assistant-->>Learner: Explain')},
    {value: 'state', label: t('状态图', 'State diagram'),
      source: t('stateDiagram-v2\n  [*] --> 学习中\n  学习中 --> 已完成\n  已完成 --> [*]', 'stateDiagram-v2\n  [*] --> Studying\n  Studying --> Completed\n  Completed --> [*]')},
  ];
}

function Diagram({source, title}: {source: string; title: string}) {
  const {language} = useContext(CodeBlockContext);
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [result, setResult] = useState<Awaited<ReturnType<typeof renderDiagram>>>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!source.trim()) {setResult(undefined); return;}
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const next = await renderDiagram(source, controller.signal);
      if (!controller.signal.aborted) setResult(next);
    }, 230);
    return () => {window.clearTimeout(timer); controller.abort();};
  }, [source, retry]);
  if (source.trim() && result?.url) return <DiagramZoom language={language} url={result.url} size={result.size}
    alt={title || t('Mermaid 图表', 'Mermaid diagram')} onError={() => setResult({issue: 'load'})}/>;
  const issue = result?.issue;
  return <div className="lesson-code-status" role="status" data-error={issue || undefined}>
    <Workflow aria-hidden="true" size={22}/>
    {!source.trim() ? t('输入代码后可展示图表', 'Enter Mermaid code to see the diagram') :
      issue === 'load' ? <>{t('图表加载失败', 'Could not load diagram')}<button type="button" onClick={() => {setResult(undefined); setRetry(n => n + 1);}}>{t('重试', 'Retry')}</button></> :
      issue === 'size' ? t('图表超过 50,000 个字符，请拆分后预览。', 'Split this diagram into fewer than 50,000 characters to preview it.') :
      issue === 'config' ? t('请移除图表配置指令或外部资源后预览。', 'Remove configuration directives or external assets to preview.') :
      result?.issue === 'syntax' ? (result.line ? t('请检查第 ' + result.line + ' 行附近的语法', 'Check the syntax near line ' + result.line) :
        t('无法绘制图表，请检查 Mermaid 语法', 'Check the Mermaid syntax to render this diagram')) :
      t('正在绘制图表…', 'Rendering diagram…')}
  </div>;
}

export default function CodeBlockView({node, editor, getPos, updateAttributes, selected}: NodeViewProps) {
  const {language, readOnly} = useContext(CodeBlockContext);
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [local, setLocal] = useState<{view?: CodeView; wrap?: boolean; collapsed?: boolean}>({});
  const [copied, setCopied] = useState<'ok' | 'error'>();
  const timeout = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timeout.current), []);
  const {title, view, wrap, collapsed} = readOnly ? {...node.attrs, ...local} : node.attrs;
  const source = node.textContent;
  const rawLanguage = String(node.attrs.language ?? '').trim().split(/\s+/)[0];
  const key = rawLanguage.toLowerCase();
  const type = Object.hasOwn(aliases, key) ? aliases[key] : key;
  const mermaid = type === 'mermaid';
  const options = [{value: '', label: t('纯文本', 'Plain text')}, ...languages];
  if (!options.some(option => option.value === type)) options.push({value: type, label: rawLanguage});
  const templates = diagramTemplates(language);
  const showCode = !mermaid || view !== 'preview';
  const showDiagram = mermaid && view !== 'code' && !collapsed;
  const toggle = (attrs: typeof local) => readOnly ? setLocal(current => ({...current, ...attrs})) : updateAttributes(attrs);

  function selectDiagram(event: MouseEvent<HTMLDivElement>) {
    if (readOnly || !editor.isEditable || !(event.target instanceof Element) ||
        !event.currentTarget.contains(event.target) ||
        event.target.closest('.lesson-diagram-controls, button:not(.lesson-code-zoom)')) return;
    const pos = getPos();
    if (pos === undefined) return;
    editor.commands.setNodeSelection(pos);
    editor.view.focus();
  }

  // View and zoom controls live outside the editable ProseMirror content.
  function diagramKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!mermaid || readOnly || editor.view.composing || !(event.target instanceof Element) ||
        !event.currentTarget.contains(event.target) || !event.target.closest('.lesson-code-diagram, .lesson-code-head') ||
        event.target.closest('input, textarea, [role=combobox][aria-expanded=true]')) return;
    const pos = getPos();
    if (pos === undefined || !handleMermaidDelete(editor, event.nativeEvent, pos)) return;
    event.preventDefault();
    event.stopPropagation();
    editor.view.focus();
  }

  function changeLanguage(value: string) {
    if (!editor.isEditable) return;
    updateAttributes({language: value || null});
    const pos = getPos();
    if (pos !== undefined && !source && !collapsed && (value !== 'mermaid' || view !== 'preview')) editor.commands.focus(pos + 1);
  }

  function applyTemplate(value: string) {
    const pos = getPos();
    const template = templates.find(item => item.value === value);
    if (pos === undefined || !template || !editor.isEditable || source.trim()) return;
    editor.chain().insertContentAt({from: pos + 1, to: pos + node.nodeSize - 1}, {type: 'text', text: template.source}).focus().run();
  }
  async function copy() {
    try {await navigator.clipboard.writeText(source); setCopied('ok');}
    catch {setCopied('error');}
    window.clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => setCopied(undefined), 2000);
  }
  const copyLabel = copied === 'ok' ? t('已复制', 'Copied') : copied === 'error' ? t('复制失败', 'Copy failed') : t('复制内容', 'Copy code');
  const foldLabel = collapsed ? t('展开', 'Expand') : t('收起', 'Collapse');
  return <NodeViewWrapper className="lesson-code" data-language={type || 'text'} data-wrap={wrap} data-view={mermaid ? view : 'code'}
    data-diagram-selected={mermaid && selected || undefined} onKeyDownCapture={diagramKey}>
    <div className="lesson-code-head" contentEditable={false}>
      <div className="lesson-code-name">
        <CodeXml size={17} aria-hidden="true"/>
        {readOnly ? <span>{title}</span> : <input value={title} maxLength={120} aria-label={t('代码块名称', 'Code block name')}
          placeholder={t('可输入代码块名称', 'Name this code block')} spellCheck={false}
          onChange={event => updateAttributes({title: event.target.value})}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault();
            const pos = getPos();
            if (pos !== undefined && showCode && !collapsed) editor.commands.focus(pos + 1);
          }}/>}
      </div>
      <div className="lesson-code-tools">
        {mermaid && !readOnly && !collapsed && <GameSelect value="" valueLabel={t('模板', 'Template')} options={templates}
          aria-label={t('Mermaid 模板', 'Mermaid template')} minMenuWidth={142} onChange={applyTemplate}
          disabled={!!source.trim()} title={source.trim() ? t('清空源码后可使用模板', 'Templates are available for empty blocks') : t('插入图表模板', 'Insert diagram template')}/>}
        {mermaid && <GameSelect value={view} aria-label={t('图表视图', 'Diagram view')} minMenuWidth={134}
          options={[{value: 'code', label: t('代码视图', 'Code view')}, {value: 'preview', label: t('展示视图', 'Diagram view')}, {value: 'full', label: t('完整视图', 'Full view')}]}
          onChange={value => toggle({view: value as CodeView, collapsed: false})}/>}
        <GameSelect className="lesson-code-language" value={type} options={options} aria-label={t('代码类型', 'Code language')}
          minMenuWidth={162} onChange={changeLanguage} disabled={readOnly}/>
        {showCode && <button type="button" className="lesson-code-action" role="switch" aria-checked={wrap} onClick={() => toggle({wrap: !wrap})}>
          {t('自动换行', 'Wrap')}<span className="lesson-code-switch"/>
        </button>}
        <button type="button" className="lesson-code-action" aria-label={copyLabel} title={copyLabel} onClick={copy} disabled={!source}>
          {copied === 'ok' ? <Check/> : <Copy/>}<span aria-live="polite">{copyLabel}</span>
        </button>
        <button type="button" className="lesson-code-action" onClick={() => toggle({collapsed: !collapsed})} aria-expanded={!collapsed} aria-label={foldLabel} title={foldLabel}>
          <span>{foldLabel}</span>{collapsed ? <ChevronDown/> : <ChevronUp/>}
        </button>
      </div>
    </div>
    <div className="lesson-code-body" hidden={collapsed}>
      <div className="lesson-code-source" hidden={!showCode}>
        <div className="lesson-code-lines" aria-hidden="true" contentEditable={false}>
          {showCode && !collapsed && source.split('\n').map((line, index) =>
            <div key={index} data-number={index + 1} data-line={wrap ? line || ' ' : ' '}/>)}
        </div>
        <NodeViewContent<'pre'> as="pre" spellCheck={false} autoCorrect="off" autoCapitalize="off" style={{whiteSpace: wrap ? 'pre-wrap' : 'pre'}}/>
      </div>
      {showDiagram && <div className="lesson-code-diagram" contentEditable={false} onClick={selectDiagram}>
        <Diagram source={source} title={title}/>
      </div>}
    </div>
  </NodeViewWrapper>;
}
