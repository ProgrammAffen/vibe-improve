// Read literal text from the authorized, same-origin preview endpoint. Large
// dependency lockfiles should not push an unbounded amount of text into a card.
export const LESSON_TEXT_PREVIEW_BYTES = 4 * 1024 * 1024;
export type LessonTextPreview = {text: string; truncated: boolean};

export function lessonPreviewMime(mimeType: string): string {
  return mimeType.split(';', 1)[0].trim().toLowerCase();
}

export function isLessonTextPreview(mimeType: string): boolean {
  const mime = lessonPreviewMime(mimeType);
  return mime !== 'text/uri-list' && (mime.startsWith('text/') ||
    mime === 'application/json' || /^application\/[\w.+-]+\+json$/.test(mime));
}

export type LessonPreviewKind = 'text' | 'web' | 'pdf' | 'image' | 'audio' | 'video';
/** Dispatch on the native-validated type, not the file name or extension. */
export function lessonPreviewKind(mimeType: string): LessonPreviewKind | undefined {
  const mime = lessonPreviewMime(mimeType);
  if (mime === 'text/uri-list') return 'web';
  if (mime === 'application/pdf') return 'pdf';
  if (isLessonTextPreview(mime)) return 'text';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
}

/** Identifies validated images even for renamed/extensionless records. Older
 * resource entries without MIME metadata still have a filename-only hint. */
export function isLessonImageResource({name, mimeType}: {name:string; mimeType?:string}): boolean {
  if (mimeType) return lessonPreviewKind(mimeType) === 'image';
  return /\.(?:apng|avif|bmp|gif|heic|heif|ico|jpe?g|jp2|png|svg|tiff?|webp)$/i.test(name);
}

function mimeCharset(mimeType: string): string | undefined {
  return /(?:^|;)\s*charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(mimeType)?.[1].toLowerCase();
}

function textEncoding(bytes: Uint8Array, mimeType: string): string {
  // A byte-order mark is authoritative, including UTF-32, whose little-endian
  // BOM starts with the same two bytes as UTF-16. Compatibility with saved
  // preview MIME values from earlier desktop versions also requires this.
  if (bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0) return 'utf-32le';
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff) return 'utf-32be';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  return mimeCharset(mimeType) || 'utf-8';
}

function decodeUtf32(bytes: Uint8Array, littleEndian: boolean, truncated: boolean): string {
  if (!truncated && bytes.length % 4 !== 0) throw new Error('incomplete scalar');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let start = 0;
  if (bytes.length >= 4 && view.getUint32(0, littleEndian) === 0xfeff) start = 4;
  // Chunk the scalar array to avoid exceeding the argument limit for large files.
  let codepoints: number[] = [];
  const chunks: string[] = [];
  for (let offset = start; offset + 3 < bytes.length; offset += 4) {
    const scalar = view.getUint32(offset, littleEndian);
    if (scalar > 0x10ffff || scalar >= 0xd800 && scalar <= 0xdfff || scalar === 0) throw new Error('invalid scalar');
    codepoints.push(scalar);
    if (codepoints.length >= 8192) {
      chunks.push(String.fromCodePoint(...codepoints));
      codepoints = [];
    }
  }
  chunks.push(String.fromCodePoint(...codepoints));
  return chunks.join('');
}

export function isMissingLessonPreviewResponse(response: Response): boolean {
  return response.status === 404 && response.headers.get('X-Vibe-Resource-Status') === 'missing';
}

// The browser's PDF, image and media decoders do not expose response
// headers. On a load failure query the existing, already-issued local grant.
export async function missingLessonPreviewURL(url: string): Promise<boolean> {
  try {return isMissingLessonPreviewResponse(await fetch(url,{method:'HEAD',cache:'no-store',redirect:'error'}));}
  catch {return false;}
}

export async function readLessonTextPreview(response: Response, limit = LESSON_TEXT_PREVIEW_BYTES, mimeType = response.headers.get('Content-Type') ?? ''): Promise<LessonTextPreview> {
  // The original may be deleted between grant issuance and the byte request.
  // Only the native preview endpoint's explicit marker confirms that case.
  if (isMissingLessonPreviewResponse(response)) throw new Error('LESSON_RESOURCE_MISSING');
  if (!response.ok) throw new Error('LESSON_TEXT_READ_FAILED');
  const reader = response.body?.getReader();
  if (!reader) return {text: '', truncated: false};
  const chunks: Uint8Array[] = [];
  let bytesRead = 0, truncated = false;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      const available = Math.max(0, limit - bytesRead);
      if (value.length > available) {
        if (available) chunks.push(value.slice(0, available));
        bytesRead += available;
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      bytesRead += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(bytesRead);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const encoding = textEncoding(bytes, mimeCharset(mimeType) ? mimeType : response.headers.get('Content-Type') ?? mimeType);
  try {
    // The native classifier supplies a verified charset for original bytes.
    // When the cap ends inside a character, drop only its incomplete suffix.
    const text = encoding === 'utf-32le' || encoding === 'utf-32be'
      ? decodeUtf32(bytes, encoding === 'utf-32le', truncated)
      : new TextDecoder(encoding, {fatal: true}).decode(bytes, {stream: truncated});
    if (text.includes('\0')) throw new Error('binary');
    return {text, truncated};
  } catch {
    throw new Error('LESSON_TEXT_ENCODING');
  }
}
