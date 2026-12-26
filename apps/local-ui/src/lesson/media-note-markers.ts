import type {LessonRecord, LessonSource} from './types';

export type TimedNote = LessonRecord & {source: LessonSource & {startMs: number}};

// Nearby timestamps share one target, keeping every note accessible even
// when the pane is resized or several notes refer to the very same instant.
export function timeMarkers(records: readonly LessonRecord[], duration: number, width: number) {
  const groups: {ms: number; notes: TimedNote[]}[] = [];
  if (duration <= 0) return groups;
  const notes = records.filter((record): record is TimedNote => {
    const ms = record.source?.startMs;
    return record.kind === 'note' && ms !== undefined && ms >= 0 && ms <= duration;
  }).sort((a, b) => a.source.startMs - b.source.startMs);
  for (const record of notes) {
    const ms = record.source.startMs;
    const last = groups.at(-1);
    if (last && (ms - last.ms) * width / duration < 22) last.notes.push(record);
    else groups.push({ms, notes: [record]});
  }
  return groups;
}
