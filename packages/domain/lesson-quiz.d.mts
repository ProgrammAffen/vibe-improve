import type { RouteAssessment } from './route-validation.mjs';
export type QuizSource = 'ai' | 'author';
export type QuizQuestion =
  | { kind: 'written'; prompt: string; criteria: string }
  | { kind: 'choice'; prompt: string; criteria: string; options: string[]; correctIndex: number };
export type QuizResult = { method: 'choice' | 'agent' | 'self'; passed: boolean; feedback: string };
export type QuizAttempt = {
  id: string;
  questions: QuizQuestion[];
  answers: (string | number | null)[];
  results: (QuizResult | null)[];
  index: number;
  submitted: boolean;
};
export type LessonQuizzes = Partial<Record<QuizSource, QuizAttempt>>;
export function generatedQuestions(raw: string): QuizQuestion[];
export function authoredQuestions(assessment: RouteAssessment | undefined, locale: string): QuizQuestion[];
export function newQuizAttempt(id: string, items: QuizQuestion[]): QuizAttempt;
export function validateLessonQuizzes(quizzes: unknown): LessonQuizzes;
export function gradedResults(raw: string, attempt: QuizAttempt): (QuizResult | null)[];
