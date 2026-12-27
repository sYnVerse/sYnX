import type { TaskCompletionStats } from "./index";

function formatHoursAndMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const rem = totalMinutes % 60;
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

/**
 * Formats an elapsed running-timer badge label (e.g. "⏱ <1m", "⏱ 12m", "⏱ 1h 5m").
 */
export function formatElapsedTimerLabel(startedAt: number, now: number): string {
  const totalMinutes = Math.floor(Math.max(0, now - startedAt) / 60_000);
  if (totalMinutes < 1) return "⏱ <1m";
  if (totalMinutes < 60) return `⏱ ${totalMinutes}m`;
  return `⏱ ${formatHoursAndMinutes(totalMinutes)}`;
}

/**
 * Formats a completion-entry duration for in-app history rows.
 */
export function formatCompletionDurationLabel(
  durationSeconds: number | null | undefined
): string {
  if (durationSeconds == null || !Number.isFinite(durationSeconds)) {
    return "No time logged";
  }
  const totalSeconds = Math.max(0, Math.round(durationSeconds));
  if (totalSeconds < 60) return "<1 min";
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  return formatHoursAndMinutes(totalMinutes);
}

function formatMinutesLabel(seconds: number): { value: number; label: string } {
  if (seconds < 60) return { value: 0, label: "<1" };
  const minutes = Math.max(1, Math.round(seconds / 60));
  return { value: minutes, label: String(minutes) };
}

/**
 * Formats a compact single-line completion timing summary for task details.
 */
export function formatTaskCompletionStatsLine(
  stats: TaskCompletionStats | null | undefined,
  options: { isRecurring: boolean; estimatedMinutes?: number | null }
): string | null {
  if (!stats || stats.timedCount === 0) return null;
  const est = options.estimatedMinutes ?? stats.estimatedMinutes ?? null;
  const hasEstimate = est != null && est > 0;

  if (options.isRecurring) {
    if (stats.averageSeconds == null) return null;
    const avg = formatMinutesLabel(stats.averageSeconds);
    const base = `Avg ${avg.label} min over last ${stats.timedCount}`;
    return hasEstimate ? `${base} • est ${est}` : base;
  }

  if (stats.lastDurationSeconds == null) return null;
  const last = formatMinutesLabel(stats.lastDurationSeconds);
  if (!hasEstimate) return `Took ${last.label} min`;
  const delta = last.value - est;
  const deltaStr = delta > 0 ? `+${delta}` : `${delta}`;
  return `Took ${last.label} min • est ${est} (${deltaStr})`;
}

/**
 * Applies an optimistic start or cancel-start update to a task item.
 */
export function applyStartTodoLocal<
  T extends { startedAt?: number | null; startedBy?: string | null },
>(todo: T, startedAt: number | null, startedBy?: string | null): T {
  if (startedAt == null) {
    return { ...todo, startedAt: undefined, startedBy: undefined };
  }
  return { ...todo, startedAt, startedBy: startedBy ?? todo.startedBy ?? undefined };
}

/** Quick-pick duration options (in minutes) offered after an untimed check-off. */
export const QUICK_PICK_DURATION_MINUTES = [15, 30, 60] as const;

export interface CompletionExportRow {
  id: string;
  todoId: string;
  listId: string;
  listName: string | null;
  taskText: string;
  startedAt: number | null;
  completedAt: number;
  durationSeconds: number | null;
  estimatedMinutes: number | null;
  timeZone: string | null;
  source: string;
}

const COMPLETIONS_CSV_HEADER =
  "id,todo_id,list_id,list_name,task_text,started_at,completed_at,duration_seconds,estimated_minutes,time_zone,source";
const FORMULA_PREFIX_CHARS = new Set(["=", "+", "-", "@", "\t", "\r"]);
const TRIMMED_FORMULA_CHARS = new Set(["=", "+", "-", "@"]);

function neutralizeCsvFormula(value: string): string {
  if (value.length === 0) return value;
  if (FORMULA_PREFIX_CHARS.has(value[0]) || TRIMMED_FORMULA_CHARS.has(value.trimStart()[0])) {
    return `'${value}`;
  }
  return value;
}

function escapeCsvCell(raw: string): string {
  if (/[",\n\r]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function formatCsvIso(ts: number | null | undefined): string {
  return typeof ts === "number" && Number.isFinite(ts) ? new Date(ts).toISOString() : "";
}

function formatCsvOptionalNumber(value: number | null | undefined): string {
  return value != null && Number.isFinite(value) ? String(value) : "";
}

function formatCompletionCsvRow(row: CompletionExportRow): string {
  return [
    escapeCsvCell(row.id),
    escapeCsvCell(row.todoId),
    escapeCsvCell(row.listId),
    escapeCsvCell(neutralizeCsvFormula(row.listName ?? "")),
    escapeCsvCell(neutralizeCsvFormula(row.taskText)),
    escapeCsvCell(formatCsvIso(row.startedAt)),
    escapeCsvCell(formatCsvIso(row.completedAt)),
    formatCsvOptionalNumber(row.durationSeconds),
    formatCsvOptionalNumber(row.estimatedMinutes),
    escapeCsvCell(row.timeZone ?? ""),
    escapeCsvCell(row.source),
  ].join(",");
}

/**
 * Formats completion log rows into an RFC-4180 CSV string with formula neutralization and CRLF endings.
 */
export function formatCompletionsCsv(rows: ReadonlyArray<CompletionExportRow>): string {
  const lines = [COMPLETIONS_CSV_HEADER, ...rows.map(formatCompletionCsvRow)];
  return `${lines.join("\r\n")}\r\n`;
}
