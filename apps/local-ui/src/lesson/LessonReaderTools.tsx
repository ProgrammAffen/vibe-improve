import { Maximize2, Minimize2 } from 'lucide-react';
import { translate, type Language } from '../i18n';

export type ReaderFocusProps = { expanded?: boolean; onExpand?: () => void };

export function ReaderSizeButton({ language, expanded, onExpand }: ReaderFocusProps & { language: Language }) {
  if (!onExpand) return null;
  const Icon = expanded ? Minimize2 : Maximize2;
  return (
    <button
      type="button"
      className="notebook-inline-action notebook-reader-size"
      aria-expanded={!!expanded}
      onClick={onExpand}
    >
      <Icon aria-hidden="true" />
      {expanded
        ? translate(language, '收起阅读', 'Close expanded view')
        : translate(language, '放大阅读', 'Expand reader')}
    </button>
  );
}

export function selectedText(container: HTMLElement | null) {
  const selection = window.getSelection();
  if (
    !container ||
    !selection ||
    selection.isCollapsed ||
    !container.contains(selection.anchorNode) ||
    !container.contains(selection.focusNode)
  )
    return '';
  return selection.toString().trim().slice(0, 10_000);
}
