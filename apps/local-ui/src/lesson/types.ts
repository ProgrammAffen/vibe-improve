import type {LessonQuizzes} from '../../../../packages/domain/lesson-quiz.mjs';
import type {JSONContent} from '@tiptap/core';
import type {AgentOptions} from '../../../../packages/domain/planning.mjs';

export type LessonIdentity = {projectId: string; routeId: string; nodeId: string};
export type {LessonSource} from '../../../../packages/domain/lesson-workspace.mjs';
import type {LessonSource} from '../../../../packages/domain/lesson-workspace.mjs';
export type LessonMessage = {id: string; role: 'user' | 'assistant'; text: string; status?: 'pending' | 'complete' | 'incomplete'};
export type LessonRecord = {
  id: string;
  kind: 'note' | 'question';
  noteId?: string;
  title: string;
  content?: JSONContent;
  source?: LessonSource;
  references?: {blockId: string; source: LessonSource}[];
  messages: LessonMessage[];
  collapsed: boolean;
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
};
export type LessonAgentInput = LessonIdentity & {
  expectedRevision: number;
  locale: 'zh-CN' | 'en';
  agentOptions: AgentOptions;
} & ({intent:'ask'|'rewrite'; blockId:string; recordId:string; targetRecordId?:string} | {intent:'quizGenerate'} | {intent:'quizGrade'; quizSource:'ai'|'author'; attemptId:string});
