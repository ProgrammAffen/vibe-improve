import type {LessonSource} from './types';

// Unlike Selection.toString(), Range.toString() uses the same UTF-16 units and
// whitespace as textContent, also across PDF text spans and inline formatting.
export function selectedSource(root: HTMLElement): LessonSource | undefined {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;
  const raw = range.toString();
  const quote = raw.trim().slice(0, 10_000).replace(/[\uD800-\uDBFF]$/, '');
  if (!quote) return;
  let offset = range.startOffset;
  // Avoid copying the prefix of a potentially multi-megabyte plaintext preview.
  if (range.startContainer !== root.firstChild || range.startContainer.nodeType !== Node.TEXT_NODE) {
    const prefix = root.ownerDocument.createRange();
    prefix.selectNodeContents(root);
    prefix.setEnd(range.startContainer, range.startOffset);
    offset = prefix.toString().length;
  }
  return {quote, textOffset: offset + raw.length - raw.trimStart().length};
}

// After a source update only recover by quote if it is still unambiguous.
export function noteOffset(text: string, {quote, textOffset}: LessonSource): number {
  if (!quote) return -1;
  if (textOffset !== undefined && textOffset >= 0 && text.startsWith(quote, textOffset)) return textOffset;
  const start = text.indexOf(quote);
  return start !== -1 && text.indexOf(quote, start + 1) === -1 ? start : -1;
}

export function noteRange(root: HTMLElement, source: LessonSource): Range | undefined {
  const start = noteOffset(root.textContent || '', source);
  if (start < 0) return;
  const end = start + source.quote.length;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = root.ownerDocument.createRange();
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const next = offset + (node as Text).length;
    if (start >= offset && start < next) range.setStart(node, start - offset);
    if (end <= next) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset = next;
  }
}

export function locateSource(root: HTMLElement, source: LessonSource): boolean {
  const range = noteRange(root, source);
  if (!range?.getClientRects().length) return false;
  // Scroll the text itself (a Markdown preview can be one very long text node).
  // Also reveal the anchor inside the outer lesson scroll pane when necessary.
  for (let node: HTMLElement | null = root; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    const rect = range.getClientRects()[0];
    const pane = node.getBoundingClientRect();
    if (/auto|scroll/.test(style.overflowY) && node.scrollHeight > node.clientHeight)
      node.scrollTop += rect.top - pane.top - node.clientHeight * 0.35;
    if (/auto|scroll/.test(style.overflowX) && (rect.left < pane.left || rect.right > pane.right))
      node.scrollLeft += rect.left - pane.left - 16;
  }
  // No inline markup or focus changes inside contenteditable.
  if (CSS.highlights && typeof Highlight !== 'undefined') {
    const mark = new Highlight(range);
    mark.priority = 1;
    const name = 'notebook-note-location';
    CSS.highlights.set(name, mark);
    window.setTimeout(() => {
      if (CSS.highlights.get(name) === mark) CSS.highlights.delete(name);
    }, 3000);
  }
  return true;
}
