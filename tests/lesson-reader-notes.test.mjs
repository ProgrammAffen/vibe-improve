import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const {outputFiles} = await build({
  entryPoints: ['note-range', 'media-note-markers'].map(name => 'apps/local-ui/src/lesson/' + name + '.ts'),
  outdir: 'tmp/checks/reader-notes', bundle: true, platform: 'node', format: 'esm', write: false,
});
const [{noteOffset}, {timeMarkers}] = await Promise.all(outputFiles.map(file =>
  import('data:text/javascript;base64,' + Buffer.from(file.contents).toString('base64'))));

test('repeated Markdown/PDF excerpts use exact UTF-16 offsets including zero', () => {
  const text = '例子\n🗺️ 例子';
  assert.equal(noteOffset(text, {quote: '例子', textOffset: 0}), 0);
  assert.equal(noteOffset(text, {quote: '例子', textOffset: 7, page: 2}), 7);
  assert.equal(noteOffset(text, {quote: '例子', textOffset: 6}), -1);
  assert.equal(noteOffset(text, {quote: '例子'}), -1);
  assert.equal(noteOffset('aaa', {quote: 'aa'}), -1);
});

test('only unique, nonempty quotes recover from stale or legacy offsets', () => {
  const text = '正文\n  hello\nworld';
  assert.equal(noteOffset(text, {quote: 'hello\nworld', textOffset: 4}), 5);
  assert.equal(noteOffset(text, {quote: 'hello\nworld'}), 5);
  assert.equal(noteOffset(text, {quote: ''}), -1);
  assert.equal(noteOffset(text, {quote: 'hello world', textOffset: 5}), -1);
});

test('timeline groups nearby notes and excludes questions and out-of-range timestamps', () => {
  const note = (id, startMs) => ({id, kind: 'note', source: {startMs}});
  const records = [note('end', 10000), note('start', 0), note('next', 270), note('another', 0),
    note('past', 11000), note('none'), {...note('ask', 1000), kind: 'question'}];
  const groups = width => timeMarkers(records, 10000, width).map(({notes}) => notes.map(n => n.id));
  assert.deepEqual(groups(500), [['start', 'another', 'next'], ['end']]);
  assert.deepEqual(groups(1000), [['start', 'another'], ['next'], ['end']]);
  assert.deepEqual(timeMarkers(records, 0, 500), []);
});
