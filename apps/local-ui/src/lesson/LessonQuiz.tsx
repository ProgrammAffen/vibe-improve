import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, CircleCheck, ClipboardList, LoaderCircle, Sparkles } from 'lucide-react';
import type { RouteNode } from '../../../../packages/domain/route-validation.mjs';
import type { AgentOptions } from '../../../../packages/domain/planning.mjs';
import {
  authoredQuestions,
  generatedQuestions,
  gradedResults,
  newQuizAttempt,
  type QuizAttempt,
  type QuizSource,
} from '../../../../packages/domain/lesson-quiz.mjs';
import { translate, type Language } from '../i18n';
import GameButton from '../components/GameButton';
import { lessonAgent, lessonAgentMessage, watchLessonAgent } from './agent';
import type { LessonWorkspace } from './types';
import './lesson-quiz.css';

type Props = {
  node: RouteNode;
  language: Language;
  agentOptions: AgentOptions;
  workspace: LessonWorkspace;
  current: () => LessonWorkspace | null;
  update: (change: (w: LessonWorkspace) => LessonWorkspace) => unknown;
  flush: () => Promise<boolean>;
  onBack: () => void;
  onBusyChange?: (busy:boolean) => void;
};

export default function LessonQuiz({
  node,
  language,
  agentOptions,
  workspace,
  current,
  update,
  flush,
  onBack,
  onBusyChange,
}: Props) {
  const t = (zh: string, en: string) => translate(language, zh, en);
  const [source, setSource] = useState<QuizSource>(
    node.assessment && !workspace.quizzes?.ai ? 'author' : 'ai',
  );
  const [page, setPage] = useState<'select' | 'attempt'>('select');
  const [pending, setPending] = useState(false),
    [confirm, setConfirm] = useState(false),
    [error, setError] = useState('');
  const saveError = t('自测记录尚未保存，请重试保存。', 'The quiz has not been saved. Retry saving.');
  const job = useRef<{ controller: AbortController; id?: string; projectId: string } | null>(null);
  const attempt = workspace.quizzes?.[source],
    item = attempt?.questions[attempt.index];
  const aiAvailable = Boolean(window.vibeNative?.projects);
  function stop() {
    const running = job.current;
    if (!running) return;
    running.controller.abort();
    job.current = null;
    if (running.id) void lessonAgent.cancel(running.projectId, running.id).catch(() => {});
  }
  useEffect(() => () => stop(), [workspace.projectId, workspace.routeId, workspace.nodeId]);
  useEffect(()=>{onBusyChange?.(pending);return()=>onBusyChange?.(false);},[pending,onBusyChange]);
  function change(fn: (a: QuizAttempt) => QuizAttempt) {
    const id = attempt?.id;
    update((w) => {
      const saved = w.quizzes?.[source];
      return saved && saved.id === id ? { ...w, quizzes: { ...w.quizzes, [source]: fn(saved) } } : w;
    });
  }
  function create(at: QuizAttempt, previousId: string | undefined) {
    update((w) =>
      w.quizzes?.[source]?.id !== previousId ? w : { ...w, quizzes: { ...w.quizzes, [source]: at } },
    );
    setConfirm(false);
    setPage('attempt');
  }
  async function useAgent(intent: 'quizGenerate' | 'quizGrade') {
    if (job.current) return;
    const running = {
      controller: new AbortController(),
      projectId: workspace.projectId,
      id: undefined as string | undefined,
    };
    const previousId = attempt?.id;
    job.current = running;
    setPending(true);
    setError('');
    try {
      if (!(await flush())) throw Error('LESSON_QUIZ_SAVE');
      const data = current();
      if (running.controller.signal.aborted || !data) return;
      if (
        data.projectId !== workspace.projectId ||
        data.routeId !== workspace.routeId ||
        data.nodeId !== workspace.nodeId ||
        data.quizzes?.[source]?.id !== previousId
      )
        throw Error('LESSON_AGENT_CONFLICT');
      const base = {
        projectId: data.projectId,
        routeId: data.routeId,
        nodeId: data.nodeId,
        locale: language,
        agentOptions,
        expectedRevision: data.revision,
      };
      if (intent === 'quizGrade' && !attempt) throw Error('LESSON_QUIZ_INVALID');
      const started = await lessonAgent.start(
        intent === 'quizGenerate'
          ? { ...base, intent }
          : { ...base, intent, quizSource: source, attemptId: attempt!.id },
      );
      running.id = started.id;
      if (running.controller.signal.aborted) {
        await lessonAgent.cancel(data.projectId, started.id);
        return;
      }
      const result = await watchLessonAgent(data.projectId, started.id, () => {}, running.controller.signal);
      if (!result || running.controller.signal.aborted) return;
      if (result.state !== 'completed') throw Error(result.errorCode || 'LESSON_AGENT_UNAVAILABLE');
      if (intent === 'quizGenerate')
        create(newQuizAttempt(crypto.randomUUID(), generatedQuestions(result.text)), previousId);
      else if (attempt) {
        const results = gradedResults(result.text, attempt);
        change((saved) => ({ ...saved, results: saved.results.map((r, i) => r ?? results[i]) }));
      }
      if (!(await flush())) throw Error('LESSON_QUIZ_SAVE');
    } catch (cause) {
      if (running.controller.signal.aborted) return;
      const code = cause instanceof Error ? cause.message : String(cause);
      setError(
        code === 'LESSON_QUIZ_INVALID'
          ? t(
              '智能体未返回完整的题目或评语，可以重试。',
              'The agent returned incomplete questions or feedback. Try again.',
            )
          : code === 'LESSON_QUIZ_SAVE'
            ? saveError
            : lessonAgentMessage(cause, language),
      );
      if (running.id) void lessonAgent.cancel(running.projectId, running.id).catch(() => {});
    } finally {
      if (job.current === running) {
        job.current = null;
        setPending(false);
      }
    }
  }
  function start(fresh = false) {
    setError('');
    if (attempt && !fresh) {
      setPage('attempt');
      return;
    }
    if (source === 'ai') {
      void useAgent('quizGenerate');
      return;
    }
    if (node.assessment)
      create(newQuizAttempt(crypto.randomUUID(), authoredQuestions(node.assessment, language)), attempt?.id);
  }
  async function back() {
    if (pending) return;
    if (!(await flush())) {
      setError(saveError);
      return;
    }
    onBack();
  }
  function answer(value: string | number) {
    change((a) => ({ ...a, answers: a.answers.map((old, i) => (i === a.index ? value : old)) }));
  }
  function submit() {
    change((a) => ({
      ...a,
      submitted: true,
      results: a.questions.map((q, i) =>
        q.kind === 'choice'
          ? {
              method: 'choice',
              passed: a.answers[i] === q.correctIndex,
              feedback: q.criteria,
            }
          : null,
      ),
    }));
  }
  const sourceName = source === 'ai' ? t('AI 出题', 'AI questions') : t('路线作者出题', 'Route author');
  const choosing = page === 'select' || !attempt || !item;
  const pendingReviews = attempt?.results.filter((r) => !r).length ?? 0;
  return (
    <section className="lesson-quiz" aria-label={t('小节自测', 'Lesson quiz')}>
      <div className="lesson-quiz-wrap">
        <GameButton
          className="lesson-quiz-back"
          variant="secondary"
          leadingIcon={<ArrowLeft />}
          disabled={pending}
          onClick={() => void back()}
        >
          {t('返回学习', 'Back to lesson')}
        </GameButton>
        <article className="lesson-quiz-sheet">
          <header className="lesson-quiz-head">
            <span>
              <ClipboardList size={16} />
              {choosing ? node.title : sourceName}
            </span>
            <h2>
              {choosing
                ? t('小节自测', 'Lesson quiz')
                : attempt.submitted
                  ? t('核对作答', 'Review answers')
                  : t(`第 ${attempt.index + 1} 题`, `Question ${attempt.index + 1}`) +
                    ' / ' +
                    attempt.questions.length}
            </h2>
            {!choosing && !attempt.submitted && (
              <progress value={attempt.index + 1} max={attempt.questions.length} />
            )}
          </header>
          <div className="lesson-quiz-body">
            {choosing ? (
              <>
                <h3>{t('选择题目来源', 'Choose a question source')}</h3>
                <div className="lesson-quiz-sources">
                  {(['ai', 'author'] as const).map((s) => (
                    <button
                      type="button"
                      key={s}
                      disabled={pending || (s === 'author' && !node.assessment && !workspace.quizzes?.author)}
                      aria-pressed={source === s}
                      onClick={() => {
                        setSource(s);
                        setError('');
                        setConfirm(false);
                      }}
                    >
                      {s === 'ai' ? <Sparkles /> : <BookOpen />}
                      <strong>
                        {s === 'ai' ? t('AI 出题', 'AI questions') : t('路线作者出题', 'Route author')}
                      </strong>
                      <small>
                        {s === 'ai'
                          ? t(
                              '根据本节目标、你的笔记和提问生成。',
                              'Based on your lesson goals, notes and questions.',
                            )
                          : node.assessment || workspace.quizzes?.author
                            ? t(
                                '使用路线附带的题目和评判标准。',
                                'Use the questions and criteria included with the route.',
                              )
                            : t(
                                '这条路线未附带本节题目。',
                                'No authored questions are included for this lesson.',
                              )}
                      </small>
                    </button>
                  ))}
                </div>
                {source === 'ai' && !aiAvailable && !attempt && (
                  <p>
                    {t(
                      '请在桌面 App 中连接智能体后出题。',
                      'Connect your agent in the desktop app to generate questions.',
                    )}
                  </p>
                )}
                {confirm && (
                  <p role="status">
                    {t(
                      '重新开始会替换此题源的上次作答。',
                      'Starting over replaces this source’s previous attempt.',
                    )}
                  </p>
                )}
                <footer className="lesson-quiz-actions">
                  {attempt && !confirm && (
                    <button
                      className="lesson-quiz-link"
                      disabled={
                        pending ||
                        (source === 'ai' && !aiAvailable) ||
                        (source === 'author' && !node.assessment)
                      }
                      onClick={() => setConfirm(true)}
                    >
                      {t('重新开始', 'Start over')}
                    </button>
                  )}
                  {confirm && (
                    <button className="lesson-quiz-link" disabled={pending} onClick={() => setConfirm(false)}>
                      {t('取消', 'Cancel')}
                    </button>
                  )}
                  {!pending && (
                    <GameButton
                      disabled={source === 'ai' && !attempt && !aiAvailable}
                      onClick={() => start(confirm)}
                    >
                      {confirm
                        ? t('确认重新开始', 'Confirm restart')
                        : attempt
                          ? attempt.submitted
                            ? t('查看结果', 'View results')
                            : t('继续作答', 'Resume quiz')
                          : source === 'ai'
                            ? t('生成自测', 'Generate quiz')
                            : t('开始自测', 'Start quiz')}
                    </GameButton>
                  )}
                </footer>
              </>
            ) : !attempt.submitted ? (
              <>
                <small className="lesson-quiz-label">
                  {item.kind === 'choice'
                    ? t('单项选择', 'Single choice')
                    : t('书面作答', 'Written response')}
                </small>
                <h3 className="lesson-quiz-question" id="lesson-quiz-prompt">
                  {item.prompt}
                </h3>
                {item.kind === 'choice' ? (
                  <div className="lesson-quiz-options" role="group" aria-labelledby="lesson-quiz-prompt">
                    {item.options.map((option, i) => (
                      <button
                        key={i}
                        type="button"
                        aria-pressed={attempt.answers[attempt.index] === i}
                        onClick={() => answer(i)}
                      >
                        <b>{String.fromCharCode(65 + i)}</b>
                        {option}
                      </button>
                    ))}
                  </div>
                ) : (
                  <textarea
                    aria-labelledby="lesson-quiz-prompt"
                    value={String(attempt.answers[attempt.index] ?? '')}
                    maxLength={64000}
                    onChange={(e) => answer(e.target.value)}
                    placeholder={t('写下你的答案…', 'Write your answer…')}
                  />
                )}
                <footer className="lesson-quiz-actions">
                  <button
                    className="lesson-quiz-link"
                    onClick={() =>
                      attempt.index ? change((a) => ({ ...a, index: a.index - 1 })) : setPage('select')
                    }
                  >
                    {attempt.index ? t('上一题', 'Previous') : t('选择题源', 'Question sources')}
                  </button>
                  <GameButton
                    disabled={
                      attempt.answers[attempt.index] == null ||
                      String(attempt.answers[attempt.index]).trim() === ''
                    }
                    onClick={() =>
                      attempt.index + 1 < attempt.questions.length
                        ? change((a) => ({ ...a, index: a.index + 1 }))
                        : submit()
                    }
                  >
                    {attempt.index + 1 < attempt.questions.length
                      ? t('下一题', 'Next')
                      : t('提交作答', 'Submit answers')}
                  </GameButton>
                </footer>
              </>
            ) : (
              <>
                <p className="lesson-quiz-summary">
                  {t(
                    `${attempt.results.filter((r) => r?.passed).length} / ${attempt.questions.length} 题达标`,
                    `${attempt.results.filter((r) => r?.passed).length} / ${attempt.questions.length} passed`,
                  )}
                  {pendingReviews > 0 &&
                    ' · ' + t(`${pendingReviews} 题待评`, `${pendingReviews} awaiting review`)}
                </p>
                {attempt.questions.map((q, i) => {
                  const result = attempt.results[i];
                  return (
                    <section className="lesson-quiz-review" key={i}>
                      <h3>
                        {i + 1}. {q.prompt}
                      </h3>
                      <p>
                        <b>{t('你的答案', 'Your answer')}</b>
                        {q.kind === 'choice' ? q.options[Number(attempt.answers[i])] : attempt.answers[i]}
                      </p>
                      <p>
                        <b>{t('参考答案／评判标准', 'Answer / criteria')}</b>
                        {q.kind === 'choice' ? q.options[q.correctIndex] + '\n' + q.criteria : q.criteria}
                      </p>
                      {result ? (
                        <p className={'lesson-quiz-mark ' + (result.passed ? 'passed' : '')}>
                          <b>
                            <CircleCheck size={15} />
                            {result.passed ? t('已达标', 'Passed') : t('需回顾', 'Needs review')} ·{' '}
                            {result.method === 'agent'
                              ? t('AI 评判', 'AI review')
                              : result.method === 'self'
                                ? t('自评', 'Self-review')
                                : t('选择题', 'Single choice')}
                          </b>
                          {result.method === 'agent' && result.feedback}
                        </p>
                      ) : (
                        <div className="lesson-quiz-self">
                          <span>{t('自评', 'Self-review')}</span>
                          {[true, false].map((passed) => (
                            <button
                              key={String(passed)}
                              disabled={pending}
                              onClick={() =>
                                change((a) => ({
                                  ...a,
                                  results: a.results.map((r, j) =>
                                    j === i
                                      ? {
                                          method: 'self',
                                          passed,
                                          feedback: passed
                                            ? t('自评达标', 'Self-assessed as passed')
                                            : t('自评需回顾', 'Self-assessed as needing review'),
                                        }
                                      : r,
                                  ),
                                }))
                              }
                            >
                              {passed ? t('达标', 'Passed') : t('需回顾', 'Needs review')}
                            </button>
                          ))}
                        </div>
                      )}
                    </section>
                  );
                })}
                <footer className="lesson-quiz-actions">
                  <button
                    className="lesson-quiz-link"
                    disabled={pending}
                    onClick={() => {
                      setPage('select');
                      setConfirm(false);
                      setError('');
                    }}
                  >
                    {t('选择题源', 'Question sources')}
                  </button>
                  {pendingReviews && aiAvailable ? (
                    <GameButton disabled={pending} onClick={() => void useAgent('quizGrade')}>
                      {t('请 AI 评判', 'Ask AI to review')}
                    </GameButton>
                  ) : (
                    <GameButton disabled={pending} onClick={() => void back()}>
                      {t('返回学习', 'Back to lesson')}
                    </GameButton>
                  )}
                </footer>
              </>
            )}
            {pending && (
              <div className="lesson-quiz-status" role="status">
                <LoaderCircle size={16} />
                {choosing
                  ? t('正在生成题目…', 'Generating questions…')
                  : t('正在核对答案…', 'Reviewing answers…')}
                <button
                  onClick={() => {
                    stop();
                    setPending(false);
                  }}
                >
                  {t('停止', 'Stop')}
                </button>
              </div>
            )}
            {error && (
              <div className="lesson-quiz-error" role="alert">
                {error}
                {error === saveError && (
                  <button
                    className="lesson-quiz-link"
                    onClick={async () => {
                      if (await flush()) setError('');
                    }}
                  >
                    {t('重试保存', 'Retry saving')}
                  </button>
                )}
              </div>
            )}
          </div>
        </article>
      </div>
    </section>
  );
}
