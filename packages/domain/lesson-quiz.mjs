import { assessmentAnswer } from './assessment.mjs';

function invalid() {
  throw new Error('LESSON_QUIZ_INVALID');
}
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, limit) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !value.includes('\0');
function shaped(value, fields) {
  if (
    !plain(value) ||
    Object.keys(value).length !== fields.length ||
    !fields.every((key) => Object.hasOwn(value, key))
  )
    invalid();
}
function question(item) {
  if (!plain(item)) invalid();
  const choice = item.kind === 'choice';
  shaped(
    item,
    choice ? ['kind', 'prompt', 'options', 'correctIndex', 'criteria'] : ['kind', 'prompt', 'criteria'],
  );
  if (!['choice', 'written'].includes(item.kind) || !text(item.prompt, 8000) || !text(item.criteria, 64000))
    invalid();
  if (
    choice &&
    (!Array.isArray(item.options) ||
      item.options.length < 2 ||
      item.options.length > 12 ||
      item.options.some((o) => !text(o, 2000)) ||
      new Set(item.options.map((o) => o.trim())).size !== item.options.length ||
      !Number.isInteger(item.correctIndex) ||
      item.correctIndex < 0 ||
      item.correctIndex >= item.options.length)
  )
    invalid();
}
function questions(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 12) invalid();
  value.forEach(question);
  return value;
}
function json(raw) {
  if (typeof raw !== 'string' || raw.length > 512000) invalid();
  const trimmed = raw.trim(),
    fenced = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);
  try {
    return JSON.parse(fenced ? fenced[1] : trimmed);
  } catch {
    invalid();
  }
}
export function generatedQuestions(raw) {
  const value = json(raw);
  shaped(value, ['questions']);
  return questions(value.questions);
}
export function authoredQuestions(assessment, locale) {
  if (!assessment) return [];
  const prompt = assessment.task,
    criteria = assessmentAnswer(assessment, locale);
  // Route authors have a free-form task and answer. Recognize only unambiguous single-choice notation.
  const key = criteria.trim().match(/^(?:(?:参考答案|正确答案|答案|answer)\s*[:：]\s*)?([A-L])\s*[.。]?$/i);
  if (key) {
    const lines = prompt.trim().split(/\r?\n/);
    const labelled = (line) => line.match(/^\s*([A-L])[.．、)）]\s*(\S.*)$/i);
    const first = lines.findIndex((line) => labelled(line));
    if (first > 0) {
      const options = lines
        .slice(first)
        .filter((line) => line.trim())
        .map(labelled);
      const correctIndex = key[1].toUpperCase().charCodeAt(0) - 65;
      if (
        options.length >= 2 &&
        options.length <= 12 &&
        correctIndex < options.length &&
        options.every(
          (option, i) =>
            option && option[1].toUpperCase().charCodeAt(0) === 65 + i && option[2].length <= 2000,
        )
      ) {
        const labels = options.map((option) => option[2].trim());
        if (new Set(labels).size === labels.length) {
          return questions([
            {
              kind: 'choice',
              prompt: lines.slice(0, first).join('\n').trim(),
              options: labels,
              correctIndex,
              criteria,
            },
          ]);
        }
      }
    }
  }
  return questions([{ kind: 'written', prompt, criteria }]);
}
export function newQuizAttempt(id, items) {
  questions(items);
  return {
    id,
    questions: items,
    answers: items.map(() => null),
    results: items.map(() => null),
    index: 0,
    submitted: false,
  };
}
export function validateLessonQuizzes(quizzes) {
  if (!plain(quizzes) || Object.keys(quizzes).some((key) => !['ai', 'author'].includes(key))) invalid();
  for (const attempt of Object.values(quizzes)) {
    shaped(attempt, ['id', 'questions', 'answers', 'results', 'index', 'submitted']);
    if (!text(attempt.id, 128) || !/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(attempt.id)) invalid();
    const items = questions(attempt.questions);
    if (
      !Array.isArray(attempt.answers) ||
      !Array.isArray(attempt.results) ||
      items.length !== attempt.answers.length ||
      items.length !== attempt.results.length ||
      !Number.isInteger(attempt.index) ||
      attempt.index < 0 ||
      attempt.index >= items.length ||
      typeof attempt.submitted !== 'boolean'
    )
      invalid();
    items.forEach((item, index) => {
      const answer = attempt.answers[index],
        result = attempt.results[index];
      if (answer === null) {
        if (attempt.submitted) invalid();
      } else if (item.kind === 'choice') {
        if (!Number.isInteger(answer) || answer < 0 || answer >= item.options.length) invalid();
      } else if (
        typeof answer !== 'string' ||
        answer.length > 64000 ||
        answer.includes('\0') ||
        (attempt.submitted && !answer.trim())
      )
        invalid();
      if (result === null) {
        if (attempt.submitted && item.kind === 'choice') invalid();
        return;
      }
      shaped(result, ['method', 'passed', 'feedback']);
      if (!attempt.submitted || typeof result.passed !== 'boolean' || !text(result.feedback, 64000))
        invalid();
      if (item.kind === 'choice') {
        if (result.method !== 'choice' || result.passed !== (answer === item.correctIndex)) invalid();
      } else if (!['agent', 'self'].includes(result.method)) invalid();
    });
  }
  return quizzes;
}
export function gradedResults(raw, attempt) {
  const value = json(raw);
  shaped(value, ['results']);
  const pending = attempt.questions
    .map((q, i) => (q.kind === 'written' && !attempt.results[i] ? i : -1))
    .filter((i) => i >= 0);
  if (!Array.isArray(value.results) || value.results.length !== pending.length) invalid();
  const remaining = new Set(pending),
    results = [...attempt.results];
  for (const item of value.results) {
    shaped(item, ['index', 'passed', 'feedback']);
    if (!remaining.delete(item.index) || typeof item.passed !== 'boolean' || !text(item.feedback, 6000))
      invalid();
    results[item.index] = { method: 'agent', passed: item.passed, feedback: item.feedback };
  }
  return results;
}
