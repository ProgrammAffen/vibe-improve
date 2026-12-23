const maxLength = 50_000;

export const diagramZoomSteps = [25, 50, 75, 100, 125, 150, 200, 250, 300, 400];
export type DiagramScale = 'original' | 'fit' | number;
export type DiagramSize = {width: number; height: number};

/** WKWebView can report the size of the first, already fitted preview as
 * naturalWidth/Height. Read the renderer's own coordinate system instead. */
export function diagramSvgSize(svg: string): DiagramSize | undefined {
  const root = svg.match(/<svg\b[^>]*>/i)?.[0];
  if (!root) return;
  const box = root.match(/\sviewBox\s*=\s*["']([^"']+)["']/i)?.[1].trim().split(/[\s,]+/).map(Number);
  if (box?.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) {
    return {width: box[2], height: box[3]};
  }
  const width = Number(root.match(/\swidth\s*=\s*["']([\d.]+)(?:px)?["']/i)?.[1]);
  const height = Number(root.match(/\sheight\s*=\s*["']([\d.]+)(?:px)?["']/i)?.[1]);
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) return {width, height};
}

/** Only an explicit fit request lets the viewport shrink the drawing. */
export function diagramImageSize(size: DiagramSize, scale: DiagramScale) {
  if (scale === 'fit' || !size.width || !size.height) return undefined;
  if (scale === 'original') return size;
  return {width: size.width * scale / 100, height: size.height * scale / 100};
}

/** Preserve the point at the middle of the visible chart across zoom steps. */
export function diagramCenter(offset: number, visible: number, total: number) {
  return total > visible ? (offset + visible / 2) / total : 0.5;
}

/** Diagram source can come from a shared lesson or an AI response. The local
 * renderer owns its configuration and must not load remote assets. */
export function diagramIssue(source: string) {
  if (source.length > maxLength) return 'size';
  if (/^\s*---\s*$|%%\s*\{|@import\b|url\s*\(|<\s*(?:img|image|iframe|script)\b|@\{[^}]*\bimg\s*:/im.test(source)) return 'config';
  return null;
}

async function loadRenderer() {
  const {default: mermaid} = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
    maxTextSize: maxLength, maxEdges: 500, htmlLabels: false,
    fontFamily: 'system-ui, sans-serif', theme: 'base',
    themeVariables: {
      primaryColor: '#e9efd9', primaryBorderColor: '#708555', primaryTextColor: '#293720',
      secondaryColor: '#f8edcd', tertiaryColor: '#fff9eb', lineColor: '#536448',
      edgeLabelBackground: '#fffbf1', fontSize: '15px',
    },
    flowchart: {htmlLabels: false, useMaxWidth: false, nodeSpacing: 26, rankSpacing: 36, padding: 12},
  });
  return mermaid;
}

let renderer: ReturnType<typeof loadRenderer> | undefined;
export async function renderDiagram(source: string, signal: AbortSignal) {
  const issue = diagramIssue(source);
  if (issue) return {issue} as const;
  const mermaid = await (renderer ??= loadRenderer()).catch(() => {renderer = undefined;});
  if (!mermaid) return {issue: 'load'} as const;
  if (signal.aborted) return;
  // Mermaid needs real text metrics. Keep its temporary nodes outside the
  // contenteditable tree, then display the result as a non-interactive image.
  const mount = document.createElement('div');
  mount.setAttribute('aria-hidden', 'true');
  mount.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;left:-10000px;top:0;width:1000px';
  document.body.appendChild(mount);
  try {
    const {svg} = await mermaid.render('diagram-' + crypto.randomUUID(), source, mount);
    return {url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), size: diagramSvgSize(svg)} as const;
  } catch (error) {
    const reported = String(error).match(/\bline\s+(\d+)\b/i)?.[1];
    const line = reported && Math.min(Number(reported), source.split('\n').length);
    return {issue: 'syntax', line} as const;
  } finally {
    mount.remove();
  }
}
