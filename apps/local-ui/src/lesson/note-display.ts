import type {JSONContent} from '@tiptap/core';
import {translate, type Language} from '../i18n';
import {timecode} from '../resources/service';
import type {LessonRecord, LessonSource, NoteStyle} from './types';

export function noteStyle(record: LessonRecord): NoteStyle {
  // Pre-existing records have no mode. Keep long entries editable as articles.
  return record.noteStyle ?? (record.source && noteExcerpt(record.content, 240).length <= 240 ? 'quick' : 'long');
}

export function noteName(record: LessonRecord, language: Language) {
  return record.title.trim() || noteExcerpt(record.content, 48) || record.source?.quote.slice(0, 48)
    || translate(language, '未命名笔记', 'Untitled note');
}

export const noteExcerpt = (value: JSONContent | undefined, limit=160): string => {
  let text='';
  function visit(node:JSONContent) {
    if(text.length>limit)return;
    if(node.text!==undefined)text+=node.text.slice(0,limit+1-text.length);
    else if(node.type==='inlineMath'||node.type==='blockMath')text+=String(node.attrs?.latex??'').slice(0,limit+1-text.length);
    else if(node.type==='hardBreak')text+=' ';
    else {if(text&&['paragraph','heading','listItem','blockquote'].includes(node.type??''))text+=' ';for(const child of node.content??[])visit(child);}
  }
  if(value)visit(value);
  const result=text.replace(/\s+/g,' ').trim();
  return result.length>limit?result.slice(0,limit)+'…':result;
};
export const sourceLabel = (source: LessonSource | undefined, language: Language) =>
  !source
    ? ""
    : [
        source.web ? translate(language, "网页摘录", "Page quote") : "",
        source.page
          ? language === "en"
            ? `p. ${source.page}`
            : `第 ${source.page} 页`
          : "",
        source.startMs === undefined
          ? ""
          : timecode(source.startMs) +
            (source.endMs === undefined ? "" : `–${timecode(source.endMs)}`),
      ]
        .filter(Boolean)
        .join(" · ");
