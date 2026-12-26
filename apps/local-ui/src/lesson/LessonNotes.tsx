import {useState} from 'react';
import type {Editor} from '@tiptap/core';
import {ArrowLeft, Check, ChevronRight, FileText, Link2, LocateFixed, Maximize2, NotebookPen, PenLine, PlayCircle, Plus, Search, Sparkles, Trash2} from 'lucide-react';
import {translate, type Language} from '../i18n';
import {RichEditor, RichEditorToolbar} from '../lesson-editor';
import {noteExcerpt, noteName, noteStyle, sourceLabel} from './note-display';
import type {LessonBlock, LessonRecord, NoteStyle} from './types';

export type NoteEntry = {block: LessonBlock; record: LessonRecord};
export type NoteEdit = Partial<Pick<LessonRecord, 'content'|'title'|'noteStyle'>>;
type Props = {
  language: Language;
  notes: NoteEntry[];
  active?: NoteEntry;
  draft: boolean;
  status: string;
  disabled: boolean;
  canDelete: boolean;
  canAsk: boolean;
  onCreate: (style: NoteStyle) => void;
  onOpen: (entry: NoteEntry) => void;
  onEdit: (change: NoteEdit) => void;
  onDone: () => Promise<void>;
  onDelete: () => void;
  onBack: () => void;
  onLocate: () => void;
  onExpand: () => void;
  onPolish: () => void;
  onQuote: (text: string) => void;
};
const styles = ['quick', 'long'] as const;
const labels = (language: Language) => ({
  all: translate(language, '全部', 'All'),
  quick: translate(language, '速记', 'Quick note'),
  long: translate(language, '长笔记', 'Long note'),
});
function materialName(block: LessonBlock, language: Language) {
  return block.title || block.url || translate(language, '本节正文', 'Lesson text');
}
function Source({entry: {block, record}, language}: {entry: NoteEntry; language: Language}) {
  const Icon = record.source?.startMs !== undefined ? PlayCircle : record.source?.web || block.kind === 'link' ? Link2 : FileText;
  const location = sourceLabel(record.source, language);
  return <span className="lesson-note-source">
    <Icon aria-hidden="true"/><span>{materialName(block, language)}</span>
    {location && <strong>{location}</strong>}
  </span>;
}

export default function LessonNotes(props: Props) {
  const {language, notes, active, onCreate, onOpen, disabled} = props;
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [filter, setFilter] = useState<NoteStyle|'all'>('all');
  const [search, setSearch] = useState('');
  const label = labels(language);
  // Keep the user's search when reading a result, clear it for a newly written note.
  if (active) return <NoteWriter key={active.record.id} {...props} active={active}/>;
  const query = search.trim().toLowerCase();
  const matches = !query ? notes : notes.filter(({record, block}) =>
    [record.title, materialName(block, language), record.source?.quote, sourceLabel(record.source, language), noteExcerpt(record.content, Infinity)]
      .some(text => text?.toLowerCase().includes(query)));
  const visible = filter === 'all' ? matches : matches.filter(({record}) => noteStyle(record) === filter);
  return <div className="lesson-notes lesson-notes-index">
    <div className="lesson-notes-create">
      {styles.map(style => <button key={style} onMouseDown={event => event.preventDefault()} disabled={disabled} onClick={() => {
        setSearch(''); setFilter('all'); onCreate(style);
      }}>
        {style === 'quick' ? <PenLine aria-hidden="true"/> : <NotebookPen aria-hidden="true"/>}
        {label[style]}<Plus aria-hidden="true"/>
      </button>)}
    </div>
    {notes.length > 0 && <>
      <label className="lesson-notes-search">
        <Search aria-hidden="true"/><input type="search" value={search} onChange={event => setSearch(event.target.value)}
          aria-label={t('搜索笔记', 'Search notes')} placeholder={t('搜索笔记、摘录或资料名', 'Search notes, quotes or sources')}/>
      </label>
      <div className="lesson-notes-filter" role="group" aria-label={t('筛选笔记','Filter notes')}>
        {(['all', ...styles] as const).map(value => <button key={value} aria-pressed={value === filter} onClick={() => setFilter(value)}>
          {label[value]} <span>{value === 'all' ? matches.length : matches.filter(({record}) => noteStyle(record) === value).length}</span>
        </button>)}
      </div>
    </>}
    <div className="lesson-notes-results">
      {visible.map(entry => {
        const {record} = entry;
        const style = noteStyle(record);
        const preview = noteExcerpt(record.content);
        return <button key={record.id} className="lesson-note-card" data-style={style} onClick={() => onOpen(entry)}>
          <span className="lesson-note-card-meta">
            {style === 'quick' ? <PenLine aria-hidden="true"/> : <NotebookPen aria-hidden="true"/>}
            {label[style]}<ChevronRight aria-hidden="true"/>
          </span>
          {(record.title.trim() || !preview) && <strong>{noteName(record, language)}</strong>}
          {record.source?.quote && <q>{record.source.quote}</q>}
          {preview && <span className="lesson-note-preview">{preview}</span>}
          <Source entry={entry} language={language}/>
        </button>;
      })}
      {!visible.length && <div className="lesson-notes-empty" role="status">
        <NotebookPen aria-hidden="true"/>
        {notes.length ? <><strong>{t('没有匹配的笔记','No matching notes')}</strong>
          <button onClick={() => {setSearch(''); setFilter('all');}}>{t('清除筛选','Clear filters')}</button></> :
          <><strong>{t('本节还没有笔记','No notes in this lesson yet')}</strong>
            <p>{t('选中原文或暂停播放，记下此刻的想法。也可以写一篇长笔记，整理整节内容。','Select text or pause playback for a quick note. Use a long note to bring the lesson together.')}</p></>}
      </div>}
    </div>
  </div>;
}

function NoteWriter({active, language, draft, status, disabled, canDelete, canAsk, onEdit, onBack, onDone, onDelete, onExpand, onLocate, onPolish, onQuote}: Props & {active: NoteEntry}) {
  const {record} = active;
  const style = noteStyle(record);
  const long = style === 'long';
  const t = (zh: string, en: string) => translate(language, zh, en);
  const label = labels(language);
  const [editor, setEditor] = useState<Editor|null>(null);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const locate = record.source?.startMs !== undefined ? t('跳转播放位置', 'Seek to time') : t('回到原文', 'View source');
  const expand = t('放大编辑笔记', 'Expand note editor');
  const remove = t('删除笔记', 'Delete note');
  const back = t('笔记列表','All notes');
  const placeholder = long ? t('整理要点，写下自己的理解…','Outline the key ideas…') : t('写下此处的解释或想法…','Write a thought or explanation…');
  return <div className="lesson-notes lesson-note-write" data-style={style}>
    <header>
      <button aria-label={back} title={back} onClick={onBack}><ArrowLeft aria-hidden="true"/><span>{back}</span></button>
      <div role="group" aria-label={t('笔记类型','Note type')}>
        {styles.map(value => <button key={value} aria-pressed={style === value}
          onClick={() => {if (value !== style) onEdit({noteStyle: value});}}>{label[value]}</button>)}
      </div>
      <button title={expand} aria-label={expand} onClick={onExpand}><Maximize2 aria-hidden="true"/></button>
    </header>
    <div className="lesson-note-sheet">
      <div className="lesson-note-origin">
        <button className="lesson-note-locate" title={locate} aria-label={locate} onClick={onLocate}>
          <Source entry={active} language={language}/><LocateFixed aria-hidden="true"/><span>{locate}</span>
        </button>
        {record.source?.quote && <blockquote>{record.source.quote}</blockquote>}
      </div>
      {(long || record.title) && <input className="lesson-note-title" name="note-title" autoComplete="off" maxLength={500}
        placeholder={t('笔记标题','Note title')} value={record.title} title={record.title} aria-label={t('笔记标题','Note title')}
        onChange={event => onEdit({title: event.target.value})}/>}
      {long && <RichEditorToolbar editor={editor} language={language} onQuote={onQuote}/>}
      <div className="lesson-note-body" data-placeholder={placeholder} data-empty={!record.content?.content?.length ||
          (record.content.content.length === 1 && record.content.content[0].type === 'paragraph' && !record.content.content[0].content?.length)}>
        <RichEditor value={record.content ?? {type: 'doc', content: [{type: 'paragraph'}]}} label={t('笔记正文','Note body')}
          language={language} onReady={instance => {setEditor(instance); if (instance && draft) instance.commands.focus('end', {scrollIntoView: false});}}
          onChange={content => onEdit({content})} onQuote={onQuote}/>
      </div>
    </div>
    {confirm ? <footer className="lesson-note-confirm">
      <strong>{t('删除这条笔记？关联对话会保留。','Delete this note? Related chats will be kept.')}</strong>
      <button onClick={() => setConfirm(false)}>{t('取消','Cancel')}</button>
      <button className="lesson-note-remove" disabled={!canDelete || disabled} onClick={onDelete}>{t('删除','Delete')}</button>
    </footer> : <footer>
      {!draft && <button className="lesson-note-remove" aria-label={remove}
        title={canDelete ? remove : t('请先处理关联的提问草稿或等待回复','Finish the linked draft or wait for the reply')}
        disabled={!canDelete || disabled || saving} onClick={() => setConfirm(true)}><Trash2 aria-hidden="true"/></button>}
      <button onClick={onPolish} disabled={!canAsk || draft || disabled || saving}><Sparkles aria-hidden="true"/>{t('AI 整理','Polish')}</button>
      <small role="status">{draft ? '' : status}</small>
      <button className="lesson-note-done" disabled={disabled || saving || draft} onClick={async () => {
        setSaving(true);
        try { await onDone(); } finally { setSaving(false); }
      }}><Check aria-hidden="true"/>{t('完成','Done')}</button>
    </footer>}
  </div>;
}
