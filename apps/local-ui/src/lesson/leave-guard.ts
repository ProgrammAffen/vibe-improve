/** The current mounted lesson owns its save/draft confirmation. */
export type LessonLeaveGuard = () => Promise<boolean>;
let currentGuard: LessonLeaveGuard | undefined;

export function registerLessonLeaveGuard(guard: LessonLeaveGuard): () => void {
  currentGuard = guard;
  return () => {if (currentGuard === guard) currentGuard = undefined;};
}

export async function requestLessonLeave(): Promise<boolean> {
  try {return currentGuard ? await currentGuard() : true;}
  catch {return false;}
}

/** WebKit can treat an unhandled Backspace on a preview control or the
 * page itself as history navigation. Let the editor handle the key first. */
export function guardLessonBackspace(host: Window) {
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Backspace' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    const target = event.target as HTMLElement | null;
    if (target?.isContentEditable || target?.matches?.('input:read-write, textarea:read-write')) return;
    event.preventDefault();
  }
  host.addEventListener('keydown', onKeyDown);
  return () => host.removeEventListener('keydown', onKeyDown);
}
