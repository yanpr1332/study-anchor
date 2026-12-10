import { writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { FOCUS_EXPORT_LIMIT, formatFocusCSV, type FocusExportResult } from "../shared/focus-export";
import type { FocusSession } from "../shared/local-model";

/** The destination comes only from an explicit native save dialog. */
export async function exportFocusHistory(
  sessions: readonly FocusSession[],
  chooseFile: () => Promise<string | null>,
): Promise<FocusExportResult> {
  if (!sessions.length) return { kind: "empty" };
  if (sessions.length > FOCUS_EXPORT_LIMIT) return { kind: "too-many" };
  const csv = formatFocusCSV(sessions);
  const path = await chooseFile();
  if (!path) return { kind: "canceled" };
  if (extname(path).toLowerCase() !== ".csv") throw Error("专注记录需保存为 .csv 文件。");
  await writeFile(path,csv,{encoding:"utf8",flag:"wx",mode:0o600});
  return { kind: "saved", count: sessions.length };
}
