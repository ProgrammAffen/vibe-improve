import {useEffect, useRef, useState} from 'react';
import {AlertTriangle, CircleCheck, Clock, File, FileText, Film, Headphones, Link2, LoaderCircle, LockKeyhole, Paperclip} from 'lucide-react';
import {translate, type Language} from '../i18n';
import {
  isResourceParseFailed, resourceKey, resourceMessage, resourceService, useResourceList,
  type ResourceImport, type ResourceItem, type ResourceScope
} from '../resources/service';
import GameButton from './GameButton';
import Modal from './Modal';
import './resources.css';

const UNDO_DURATION_MS = 12000;

const formatIcons = {pdf: FileText, document: FileText, captions: FileText, audio: Headphones, video: Film, web: Link2, file: File};
export const resourceFormatLabels: Record<ResourceItem['format'], [string, string]> = {
  pdf: ['PDF', 'PDF'], document: ['文档', 'Document'], captions: ['字幕', 'Captions'],
  audio: ['音频', 'Audio'], video: ['视频', 'Video'], web: ['网页', 'Web page'], file: ['文件', 'File']
};
export const resourceReasons: Record<string, [string, string]> = {
  encrypted: ['PDF 已加密，请添加解锁版。', 'Add an unlocked copy of this PDF.'],
  somePages: ['部分页面未能读出正文。', 'Some pages have no readable text.'],
  sizeLimited: ['只提取了部分正文。', 'Only part of the text was extracted.'],
  fileTooLarge: ['文件超过解析大小，仅保留原件。', 'This file is too large to read. The original is available.'],
  storageFull: ['资料摘录空间不足，仅保留原件。', 'Excerpt storage is full. The original is available.'],
  encoding: ['无法识别文字编码。', 'The text encoding could not be read.'],
  empty: ['没有读到可用正文。', 'No readable text was found.'],
  emptyPage: ['没有读到公开正文。可以添加本地副本。', 'No public article text was found. You can add a local copy.'],
  invalidLink: ['网页链接无效。', 'The page link is invalid.'],
  unreachableLink: ['无法访问此公开地址。', 'This public address could not be reached.'],
  network: ['网页读取失败，请重试。', 'The page could not be read. Try again.'],
  requiresLogin: ['网页需要登录或访问权限，可以添加本地副本。', 'The page requires access. You can add a local copy.'],
  unsupported: ['此格式可作为附件。', 'This format is available as an attachment.'],
  moved: ['原文件已移动或更新，请重新添加。', 'The file moved or changed. Add it again.'],
  readFailed: ['未能读取文件，请重试。', 'Could not read the file. Try again.'],
  captionsNeeded: ['可导入 SRT/VTT 字幕，或将音轨转成带时间码的文字。', 'Import SRT/VTT captions or transcribe the audio track into timestamped text.'],
  invalidCaptions: ['没有读到有效字幕。请选择带时间码的字幕。', 'Add captions with valid timestamps.'],
  someCaptions: ['只读到部分字幕。', 'Only part of the captions could be read.'],
  speechUnavailable: ['本机不支持转写此音轨，可添加字幕。', 'On-device transcription is unavailable for this track. You can add captions.'],
  speechFailed: ['转写中断，可从已保存的位置继续。', 'Transcription was interrupted. You can resume from the saved position.'],
  speechPaused: ['转写已暂停，进度已保存。', 'Transcription paused. Progress was saved.'],
  speechPartial: ['本机转写仅覆盖部分音频。', 'The transcript covers part of the audio.'],
  noSpeech: ['未识别到可用的语音文字，可以添加字幕。', 'No spoken text was recognized. You can add captions.'],
  noAudio: ['未找到音轨，可添加字幕。', 'No audio track was found. You can add captions.']
};

export function ResourceIcon({format}: {format: ResourceItem['format']}) {
  const Icon = formatIcons[format];
  return <span className="resource-type-icon"><Icon aria-hidden="true"/></span>;
}

export function ResourceBadge({item, language, planning}: {item: ResourceItem; language: Language; planning: boolean}) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const appearance = {
    pending: [Clock, t('待解析', 'Pending')],
    processing: [LoaderCircle, item.reason === 'transcribing' ? t('转写中', 'Transcribing') : t('解析中', 'Parsing')],
    ready: [CircleCheck, t('已解析', 'Parsed')],
    partial: [AlertTriangle, t('部分可用', 'Partial')],
    needsAttention: [item.reason === 'requiresLogin' ? LockKeyhole : AlertTriangle, item.reason === 'speechPaused'
      ? t('已暂停', 'Paused') : t('需处理', 'Needs action')],
    attachment: [Paperclip, t('仅附件', 'Attachment')]
  } as const;
  if (planning && isResourceParseFailed(item)) return <span className="resource-badge is-needsAttention">
    <AlertTriangle aria-hidden="true"/>{t('解析失败', 'Failed')}
  </span>;
  const [Icon, label] = appearance[item.status];
  return <span className={'resource-badge is-' + item.status}><Icon aria-hidden="true"/>{label}</span>;
}

export function reportMessage(report: ResourceImport, language: Language, lesson: boolean) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const summary = [t('已添加 ' + report.added + ' 项', 'Added ' + report.added)];
  if (report.duplicates) summary.push(t('跳过 ' + report.duplicates + ' 项重复资料', report.duplicates + ' duplicates skipped'));
  if (report.overLimit) summary.push(t(report.overLimit + ' 项超出上限。' + (lesson ? '' : '可在小节背包补加。'),
    report.overLimit + ' over the limit.' + (lesson ? '' : ' Add them later in a lesson backpack.')));
  if (report.invalidLines.length) {
    const lines = report.invalidLines.slice(0, 10).join(language === 'en' ? ', ' : '、');
    const suffix = report.invalidLines.length > 10 ? '…' : '';
    summary.push(t('无效链接行 ' + lines + suffix, 'Invalid link lines ' + lines + suffix));
  }
  if (report.unsupportedFiles?.length) {
    const names = report.unsupportedFiles.slice(0, 10).join(language === 'en' ? ', ' : '、');
    const extra = report.unsupportedFiles.length - 10;
    summary.push(t(
      '不支持以下文件格式，未导入：' + names + (extra > 0 ? ' 等 ' + report.unsupportedFiles.length + ' 个文件' : ''),
      'Unsupported files (not imported): ' + names + (extra > 0 ? ' (' + report.unsupportedFiles.length + ' total)' : ''),
    ));
  }
  if (report.skipped) summary.push(t(report.skipped + ' 个项目不可读取或为链接文件', report.skipped + ' unreadable files or aliases skipped'));
  if (report.scanLimited) summary.push(t('还有文件未扫描', 'Some files were not scanned'));
  return summary.join(' · ');
}

type ResourceDialogProps = {
  projectId: string;
  language: Language;
  onClose: () => void;
  onChooseLibrary: () => void;
  list: ReturnType<typeof useResourceList>;
  scope: ResourceScope;
  inherited?: ResourceItem[];
};
export default function ResourceDialog({projectId, language, list, scope, inherited = [], onChooseLibrary, onClose}: ResourceDialogProps) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [linksOpen, setLinksOpen] = useState(false);
  const [links, setLinks] = useState('');
  const linkInput = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [removed, setRemoved] = useState<{item: ResourceItem; expires: number}[]>([]);
  const items = [...list.items, ...inherited.filter(item => !list.items.some(value => resourceKey(value) === resourceKey(item)))];

  useEffect(() => {
    if (linksOpen) linkInput.current?.focus();
  }, [linksOpen]);

  useEffect(() => {
    if (!removed.length) return;
    const nextExpiration = Math.min(...removed.map(entry => entry.expires));
    const timer = window.setTimeout(() => setRemoved(values => values.filter(entry => entry.expires > Date.now())), Math.max(0, nextExpiration - Date.now()));
    return () => window.clearTimeout(timer);
  }, [removed]);

  function detach(item: ResourceItem) {
    // Only the association with this lesson is removed, not the source in the
    // project library. Record the undo as soon as detach succeeds.
    void run(async () => {
      await resourceService.change(projectId, 'detach', item, scope);
      setRemoved(values => [...values.filter(value => resourceKey(value.item) !== resourceKey(item)), {item, expires: Date.now() + UNDO_DURATION_MS}]);
    });
  }
  function undo(item: ResourceItem) {
    void run(async () => {
      const report = await resourceService.attachLesson(projectId, item, scope);
      if (report.unsupportedFiles?.length) throw new Error('RESOURCE_UNSUPPORTED_FILE');
      if (report.overLimit) throw new Error('RESOURCE_LIMIT');
      if (!report.added && !report.duplicates) throw new Error('RESOURCE_UNAVAILABLE');
      setRemoved(values => values.filter(value => resourceKey(value.item) !== resourceKey(item)));
      return report;
    }, () => setFeedback(t('已恢复资料', 'Resource restored')));
  }

  async function run<T>(work: () => Promise<T>, completed?: (value: T) => void, refresh = true) {
    setBusy(true);setError('');setFeedback('');
    try {
      const outcome = await work();
      if (refresh) await list.refresh();
      completed?.(outcome);
    } catch (cause) {setError(resourceMessage(cause, language));}
    finally {setBusy(false);}
  }
  function added(report: ResourceImport | null) {
    if (report) setFeedback(reportMessage(report, language, true));
  }
  function submitLinks() {
    if (!links.trim()) return;
    void run(() => resourceService.addLinks(projectId, links, scope), report => {
      added(report);
      if (!report.invalidLines.length && !report.overLimit) {setLinks('');setLinksOpen(false);}
    });
  }
  const linksCount = list.items.filter(value => value.format === 'web').length;
  const fileCount = list.items.length - linksCount;
  const fileLimit = list.limits?.lessonFiles, linkLimit = list.limits?.lessonLinks;
  const filesFull = fileLimit !== undefined && fileCount >= fileLimit;
  const linksFull = linkLimit !== undefined && linksCount >= linkLimit;

  return <Modal title={t('小节资料', 'Lesson resources')} className="resource-dialog lesson-resource-dialog"
    closeLabel={t('关闭', 'Close')} onClose={onClose} busy={busy} focusHeading>
    <div className="resource-toolbar">
      <GameButton variant="secondary" leadingIcon={<File aria-hidden="true"/>} disabled={busy || filesFull}
        onClick={() => void run(() => resourceService.addFiles(projectId, scope), added)}>{t('添加文件', 'Add files')}</GameButton>
      <GameButton variant="secondary" leadingIcon={<Link2 aria-hidden="true"/>} disabled={busy || (linksFull && !linksOpen)}
        aria-expanded={linksOpen} onClick={() => setLinksOpen(value => !value)}>{t('添加链接', 'Add links')}</GameButton>
      <GameButton variant="secondary" leadingIcon={<FileText aria-hidden="true"/>} disabled={busy}
        onClick={onChooseLibrary}>{t('从项目资料库添加', 'Add from project')}</GameButton>
      {fileLimit !== undefined && linkLimit !== undefined && <span className="resource-counts">
        {t('文件', 'Files')} {fileCount}/{fileLimit} · {t('链接', 'Links')} {linksCount}/{linkLimit}
      </span>}
    </div>
    {linksOpen && <form className="resource-link-form" onSubmit={event => {event.preventDefault();submitLinks();}}>
      <label htmlFor="lesson-resource-urls">{t('每行一个网页链接', 'One web link per line')}</label>
      <textarea name="lesson-resource-urls" autoComplete="off" ref={linkInput} id="lesson-resource-urls" value={links} onChange={event => setLinks(event.target.value)} maxLength={48_000}
        rows={3} placeholder={'https://example.org/guide\nhttps://example.org/notes'} readOnly={busy}/>
      <GameButton type="submit" disabled={busy || linksFull || !links.trim()}>{t('添加', 'Add')}</GameButton>
    </form>}
    {feedback && <p className="resource-feedback" role="status">{feedback}</p>}
    {error && <p role="alert" className="form-message is-error">{error}</p>}
    {Boolean(list.error) && <div className="resource-retry"><p role="alert">{resourceMessage(list.error, language)}</p>
      <button className="resource-link-button" type="button" onClick={() => void list.refresh().catch(() => {})}>{t('重试', 'Retry')}</button>
    </div>}
    <div className="resource-dialog-content">
      {removed.length > 0 && <ul className="resource-undo-list">
        {removed.map(({item}) => <li key={resourceKey(item)}>
          <span role="status">{t('已移除 ', 'Removed ')}{item.name}</span>
          <button className="resource-link-button" type="button" disabled={busy} onClick={() => undo(item)}
            aria-label={t('撤销移除 ', 'Undo remove ') + item.name}>{t('撤销', 'Undo')}</button>
        </li>)}
      </ul>}
      {items.length ? <ul className="lesson-resource-list">
        {items.map(item => <li className="resource-attachment-row" key={resourceKey(item)}>
          <ResourceIcon format={item.format}/>
          <span className="resource-name-group"><strong title={item.name}>{item.name}</strong>
            <small>{t(...resourceFormatLabels[item.format])}</small></span>
          <div className="resource-detail-actions">
            <button className="resource-link-button" type="button" disabled={busy || item.removed}
              aria-label={t('打开原件 ', 'Open original ') + item.name}
              onClick={() => void run(() => resourceService.open(projectId, item), undefined, false)}>{t('打开原件', 'Open original')}</button>
            {list.items.some(value => resourceKey(value) === resourceKey(item)) && <button className="resource-link-button is-danger" type="button" disabled={busy}
              aria-label={t('移除 ', 'Remove ') + item.name}
              onClick={() => detach(item)}>{t('移除', 'Remove')}</button>}
          </div>
        </li>)}
      </ul> : <div className="resource-empty">{list.loaded ? t('尚未添加资料', 'No resources added') : t('正在读取资料…', 'Loading resources…')}</div>}
    </div>
    <footer className="resource-dialog-footer">
      <span className="resource-footer-status" role="status">{t(items.length + ' 项资料', items.length + ' resources')}</span>
      <GameButton variant="secondary" onClick={onClose} disabled={busy}>{t('完成', 'Done')}</GameButton>
    </footer>
  </Modal>;
}
