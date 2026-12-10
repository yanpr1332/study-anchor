import type { FocusSession } from "./local-model";

export const FOCUS_EXPORT_LIMIT = 10_000;
export type FocusExportResult = { kind: "saved"; count: number } |
  { kind: "empty" | "canceled" | "too-many" };

const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
const safeTitle = (value: string) => /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(value) ? "'" + value : value;

/** Portable local report, not a sync format or a full database backup. */
export function formatFocusCSV(sessions: readonly FocusSession[]): string {
  const header="title,started_at_utc,ended_at_utc,time_source,planned_minutes,elapsed_seconds,completed,points";
  const rows=sessions.map(s=>[
    quote(safeTitle(s.title)),quote(new Date(s.startedAt).toISOString()),quote(new Date(s.endedAt).toISOString()),
    s.timeSource,s.plannedMinutes,s.elapsedSeconds,s.completed?"true":"false",s.points,
  ].join(","));
  return "\uFEFF"+[header,...rows].join("\r\n")+"\r\n";
}
