import type {LessonQuizzes} from '../../../../packages/domain/lesson-quiz.mjs';
import type {JSONContent} from '@tiptap/core';
import type {AgentOptions} from '../../../../packages/domain/planning.mjs';
import type {ProviderId} from '../agents/domain';

export type LessonIdentity = {projectId: string; routeId: string; nodeId: string};
export type {LessonSource} from '../../../../packages/domain/lesson-workspace.mjs';
import type {LessonSource} from '../../../../packages/domain/lesson-workspace.mjs';
export type {LessonMessage} from '../../../../packages/domain/lesson-workspace.mjs';
import type {LessonMessage} from '../../../../packages/domain/lesson-workspace.mjs';
export type NoteStyle = 'quick' | 'long';
export type LessonRecord = {
  id: string;
  kind: 'note' | 'question';
  noteId?: string;
  noteStyle?: NoteStyle;
  title: string;
  content?: JSONContent;
  source?: LessonSource;
  references?: {blockId: string; source: LessonSource}[];
  messages: LessonMessage[];
  collapsed: boolean;
};
export type LessonNoteTools = {
  records: readonly LessonRecord[];
  bindSource?: (capture: (() => LessonSource | undefined) | undefined) => void;
  onCreate: (source: LessonSource) => void;
  onOpen: (recordId: string) => void;
  target?: {recordId: string; source: LessonSource; request: number};
  onLocate: (request: number, found: boolean) => void;
};
export type LessonBlock = {
  id: string;
  kind: 'text' | 'math' | 'resource' | 'link';
  content?: JSONContent;
  latex?: string;
  resource?: {id: string; version: string}; galleryId?: string;
  url?: string;
  title?: string;
  collapsed: boolean;
  records: LessonRecord[];
};
export type LessonWorkspace = LessonIdentity & {schemaVersion: 1; revision: number; quizzes?: LessonQuizzes; blocks: LessonBlock[]};
export type LessonAgentJob = {
  id: string;
  state: 'pending' | 'completed' | 'failed' | 'cancelled';
  text: string;
  editText?: string;
  stage?: string;
  errorCode?: string;
  provider?: ProviderId;
};
export type LessonAgentInput = LessonIdentity & {
  expectedRevision: number;
  locale: 'zh-CN' | 'en';
  agentOptions: AgentOptions;
} & ({intent:'ask'|'rewrite'; blockId:string; recordId:string; targetRecordId?:string} | {intent:'quizGenerate'} | {intent:'quizGrade'; quizSource:'ai'|'author'; attemptId:string});
