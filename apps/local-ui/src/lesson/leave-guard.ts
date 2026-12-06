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
