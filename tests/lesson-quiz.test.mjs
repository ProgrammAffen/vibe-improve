import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generatedQuestions,
  authoredQuestions,
  newQuizAttempt,
  gradedResults,
} from '../packages/domain/lesson-quiz.mjs';
import {
  validateLessonWorkspace,
  resetLessonWorkspace,
  emptyLessonWorkspace,
} from '../packages/domain/lesson-workspace.mjs';
const id = { projectId: 'proj_11111111-1111-1111-1111-111111111111', routeId: 'route', nodeId: 'node' };
const mc = {
  kind: 'choice',
  prompt: 'Which?',
  options: ['A', 'B'],
  correctIndex: 1,
  criteria: 'B is correct',
};
const written = { kind: 'written', prompt: 'Explain why', criteria: 'Explain the argument' };
test('generated and imported quizzes retain grading criteria and reject incomplete model output', () => {
  assert.deepEqual(generatedQuestions('```json\n' + JSON.stringify({ questions: [mc, written] }) + '\n```'), [
    mc,
    written,
  ]);
  for (const bad of [
    { ...mc, correctIndex: 2 },
    { ...mc, options: [' B', 'B'] },
    { ...written, criteria: '' },
  ])
    assert.throws(() => generatedQuestions(JSON.stringify({ questions: [bad] })), /QUIZ_INVALID/);
  const author = authoredQuestions(
    {
      task: 'Sketch a circuit',
      objectiveIds: ['a'],
      mode: 'qualitative',
      passCriteria: ['Label the ground'],
      evaluatorPrompt: 'Check continuity',
    },
    'en',
  );
  assert.match(author[0].criteria, /Label the ground[\s\S]*Check continuity/);
  const choice = { task: '选一种颜色\nA. 红\nB. 绿', answer: '答案：B', objectiveIds: ['a'] };
  assert.deepEqual(authoredQuestions(choice, 'zh-CN'), [
    { kind: 'choice', prompt: '选一种颜色', options: ['红', '绿'], correctIndex: 1, criteria: '答案：B' },
  ]);
  for (const answer of ['A 和 B', '绿色并解释原因。', 'C']) {
    assert.equal(authoredQuestions({ ...choice, answer }, 'zh-CN')[0].kind, 'written');
  }
});
test('saved quiz state survives reload, grading preserves local marks and learning reset clears attempts', () => {
  const w = emptyLessonWorkspace(id),
    a = newQuizAttempt('attempt', [mc, written]);
  const draft = { ...w, quizzes: { ai: a } };
  assert.deepEqual(validateLessonWorkspace(draft), draft);
  const scored = {
    ...a,
    submitted: true,
    answers: [1, 'Reasoning.'],
    results: [{ method: 'choice', passed: true, feedback: 'B is correct' }, null],
  };
  for (const results of [
    [],
    [{ index: 0, passed: true, feedback: 'ok' }],
    [{ index: 1, passed: 'yes', feedback: 'ok' }],
  ])
    assert.throws(() => gradedResults(JSON.stringify({ results }), scored), /QUIZ_INVALID/);
  scored.results = gradedResults(
    JSON.stringify({ results: [{ index: 1, passed: true, feedback: 'Reasoning matches the rubric.' }] }),
    scored,
  );
  const saved = { ...w, quizzes: { ai: scored } };
  assert.deepEqual(validateLessonWorkspace(saved), saved);
  assert.equal(resetLessonWorkspace(saved, id).quizzes, undefined);
  assert.throws(
    () => validateLessonWorkspace({ ...w, quizzes: { ai: { ...scored, answers: [0, 'Reasoning.'] } } }),
    /QUIZ_INVALID/,
  );
});
