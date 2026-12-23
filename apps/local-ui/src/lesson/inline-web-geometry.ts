type Rect = {x: number; y: number; width: number; height: number};
type Edges = {left: number; top: number; right: number; bottom: number};
export type InlineGeometry = {
  frame: Rect;
  clip: Rect;
  viewport: {width: number; height: number};
  occlusions?: Rect[];
  interactive?: boolean;
};
const emptyClip: Rect = {x: 0, y: 0, width: 0, height: 0};
const clippingOverflow = /^(auto|scroll|hidden|clip|overlay)$/;
const menus = '.game-select-options, .notebook-insert-menu';
const coveringUI = menus + ', .notebook-toast';
// Match the bounded list accepted by InlineBrowserPlacement.
const maximumOcclusions = 16;

function intersect(a: Edges, b: Edges): Edges {
  return {left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom)};
}
function hasArea(rect: Edges) {
  return rect.right - rect.left >= 1 && rect.bottom - rect.top >= 1;
}
function toRect(rect: Edges): Rect {
  return {x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top};
}
function union(a: Edges, b: Edges): Edges {
  return {left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom)};
}
function visibleBox(element: Element): Edges | undefined {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return style.visibility !== 'hidden' && style.visibility !== 'collapse' && style.display !== 'none' && hasArea(box) ? box : undefined;
}

export function readInlineGeometry(slot: HTMLElement): InlineGeometry {
  const box = slot.getBoundingClientRect();
  const viewport = {width: window.innerWidth, height: window.innerHeight};
  const frame = {x: box.left, y: box.top, width: box.width, height: box.height};
  let clip = intersect(box, {left: 0, top: 0, right: viewport.width, bottom: viewport.height});
  const hidden = {frame, clip: emptyClip, viewport};
  // Full-screen modal/backdrop, detached/collapsed and actively resizing cards
  // must still release the native surface completely.
  if (document.hidden || !hasArea(clip) || slot.closest('[inert], [aria-hidden="true"], [data-inline-web-paused]') || document.querySelector('dialog[open]')) return hidden;

  // Native content must not cover the notebook toolbar, its scrollbar, or the chat column.
  for (let parent = slot.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    const clipsX = clippingOverflow.test(style.overflowX), clipsY = clippingOverflow.test(style.overflowY);
    if (!clipsX && !clipsY) continue;
    const outer = parent.getBoundingClientRect();
    const left = outer.left + parent.clientLeft, top = outer.top + parent.clientTop;
    clip = intersect(clip, {
      left: clipsX ? left : clip.left, right: clipsX ? left + parent.clientWidth : clip.right,
      top: clipsY ? top : clip.top, bottom: clipsY ? top + parent.clientHeight : clip.bottom,
    });
    if (!hasArea(clip)) return hidden;
  }
  // A native web view is a sibling of the notebook's WebKit view, not a DOM
  // child. Only carve out the actual popup rectangles; keep its remaining real
  // webpage visible. While a menu is open, mouse events go to the notebook so
  // clicking the visible page dismisses the menu without also clicking a link.
  const occluded: Edges[] = [];
  let menuOpen = false;
  for (const element of document.querySelectorAll(coveringUI)) {
    const box = visibleBox(element);
    if (!box) continue;
    if (element.matches(menus)) menuOpen = true;
    const overlap = intersect(clip, box);
    if (hasArea(overlap)) occluded.push(overlap);
  }
  // In the unlikely case that many popups coexist, merge their bounding
  // rectangle instead of truncating a covering element or rejecting the page.
  const occlusions = (occluded.length > maximumOcclusions ? [occluded.reduce(union)] : occluded).map(toRect);
  return {frame, viewport, clip: toRect(clip), ...(occlusions.length ? {occlusions} : {}), ...(menuOpen ? {interactive: false} : {})};
}
