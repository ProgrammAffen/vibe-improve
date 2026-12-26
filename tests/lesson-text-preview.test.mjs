import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const {outputFiles} = await build({
  entryPoints: ['apps/local-ui/src/lesson/lesson-text-preview.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const {isLessonTextPreview, lessonPreviewKind, isLessonImageResource, readLessonTextPreview} = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

test('JSON and literal source text are previewable, but web links and binary media are not treated as text', () => {
  for (const mime of ['text/plain; charset=utf-8', 'text/markdown', 'application/json; charset=UTF-8', 'application/vnd.example+json', 'TEXT/PLAIN']) {
    assert.equal(isLessonTextPreview(mime), true, mime);
  }
  for (const mime of ['text/uri-list', 'text/uri-list; charset=utf-8', 'application/pdf', 'application/zip', 'image/png', 'video/mp4']) {
    assert.equal(isLessonTextPreview(mime), false, mime);
  }
});

test('source previews preserve JSON whitespace, Unicode, and literal markup without parsing or evaluating it', async () => {
  const text = '{\n  "package": "学习资料",\n  "comment": "<script>literal source</script>"\n}\n';
  assert.deepEqual(await readLessonTextPreview(new Response(text)), {text, truncated: false});
  assert.deepEqual(await readLessonTextPreview(new Response('')), {text: '', truncated: false});
  // JSON and source files with a UTF-16 BOM still render as characters.
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  assert.deepEqual(await readLessonTextPreview(new Response(utf16)), {text, truncated: false});
});

test('large lockfiles are bounded and a character split at the cap is not corrupted', async () => {
  const text = 'AB学习';
  const bytes = new TextEncoder().encode(text);
  assert.deepEqual(await readLessonTextPreview(new Response(bytes), 4), {text: 'AB', truncated: true});
  assert.deepEqual(await readLessonTextPreview(new Response(bytes), bytes.length), {text, truncated: false});
  assert.deepEqual(await readLessonTextPreview(new Response(bytes), 5), {text: 'AB学', truncated: true});
  await assert.rejects(readLessonTextPreview(new Response(new Uint8Array([0xc0, 0xaf]))), /LESSON_TEXT_ENCODING/);
  await assert.rejects(readLessonTextPreview(new Response('a\0b')), /LESSON_TEXT_ENCODING/);
  await assert.rejects(readLessonTextPreview(new Response('missing', {status: 404})), /LESSON_TEXT_READ_FAILED/);
  await assert.rejects(readLessonTextPreview(new Response('', {status: 404, headers:{'X-Vibe-Resource-Status':'missing'}})), /LESSON_RESOURCE_MISSING/);
});

test('native preview type dispatch covers every supported reader including extensionless files', () => {
  for (const [mime, kind] of [
    ['text/plain; charset=gb18030', 'text'],
    ['text/markdown; charset=utf-8', 'text'],
    ['text/uri-list', 'web'],
    ['APPLICATION/PDF', 'pdf'],
    ['Image/AVIF', 'image'],
    ['audio/wav; codecs=1', 'audio'],
    ['video/mp4', 'video'],
    ['application/octet-stream', undefined],
  ]) assert.equal(lessonPreviewKind(mime), kind, mime);
  assert.equal(isLessonImageResource({name:'image-bytes', mimeType:'image/png'}), true);
  assert.equal(isLessonImageResource({name:'not-a-picture.png', mimeType:'text/plain; charset=utf-8'}), false);
  assert.equal(isLessonImageResource({name:'OLD-PICTURE.JP2'}), true);
  assert.equal(isLessonImageResource({name:'config'}), false);
});

test('native-validated charset is used instead of guessing by extension', async () => {
  // UTF-16 without BOM, specified by the native preview response.
  const utf16le = Buffer.from('Hello 学习', 'utf16le');
  const utf16be = Buffer.from(utf16le).swap16();
  assert.deepEqual(await readLessonTextPreview(new Response(utf16le, {headers:{'Content-Type':'text/plain; charset=utf-16le'}})), {text:'Hello 学习',truncated:false});
  assert.deepEqual(await readLessonTextPreview(new Response(utf16be), undefined, 'text/markdown; charset="UTF-16BE"'), {text:'Hello 学习',truncated:false});
  const chinese = new Uint8Array([0xd1,0xa7,0xcf,0xb0]);
  assert.deepEqual(await readLessonTextPreview(new Response(chinese, {headers:{'Content-Type':'text/plain; charset=gb18030'}})), {text:'学习',truncated:false});
  assert.deepEqual(await readLessonTextPreview(new Response(chinese), 3, 'text/plain; charset=gb18030'), {text:'学',truncated:true});
  const european = new Uint8Array([0x63,0x61,0x66,0xe9]);
  assert.deepEqual(await readLessonTextPreview(new Response(european, {headers:{'Content-Type':'text/plain; charset=windows-1252'}})), {text:'café',truncated:false});
  await assert.rejects(readLessonTextPreview(new Response(european), undefined, 'text/plain; charset=bad-charset'),/LESSON_TEXT_ENCODING/);
  await assert.rejects(readLessonTextPreview(new Response(new Uint8Array([0x61,0x00,0x62])), undefined, 'text/plain; charset=windows-1252'),/LESSON_TEXT_ENCODING/);
});

test('UTF-32 (including BOM and astral characters) on original bytes retains valid scalars and clips only incomplete suffix', async () => {
  for (const littleEndian of [true,false]) {
    const charset = littleEndian ? 'utf-32le' : 'utf-32be';
    const encoding = fn => {
      const bytes = Buffer.alloc(4 * fn.length);
      fn.forEach((value,i) => littleEndian ? bytes.writeUInt32LE(value,i * 4) : bytes.writeUInt32BE(value,i * 4));
      return bytes;
    };
    const bytes = encoding([0xfeff,0x41,0x5b66,0x1f600]);
    assert.deepEqual(await readLessonTextPreview(new Response(bytes)), {text:'A学😀',truncated:false});
    assert.deepEqual(await readLessonTextPreview(new Response(bytes), 14), {text:'A学',truncated:true});
    assert.deepEqual(await readLessonTextPreview(new Response(bytes.subarray(4)), undefined, `text/plain; charset=${charset}`), {text:'A学😀',truncated:false});
    for (const invalid of [0,0xd800,0x110000]) await assert.rejects(readLessonTextPreview(new Response(encoding([0xfeff,invalid]))), /LESSON_TEXT_ENCODING/);
    await assert.rejects(readLessonTextPreview(new Response(bytes.subarray(0, 14))), /LESSON_TEXT_ENCODING/);
  }
});
