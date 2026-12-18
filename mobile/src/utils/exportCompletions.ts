import * as Clipboard from "expo-clipboard";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { callMobileApi } from "../api/callMobileApi";
import { API_ENDPOINTS } from "../shared";
import { getErrorMessage } from "./feedback";

export type ExportCompletionsResult =
  | { status: "shared"; filename: string; uri: string }
  | { status: "copied"; filename: string }
  | { status: "empty"; message: string }
  | { status: "error"; message: string };

/**
 * Formats the local calendar date as `synx-completions-YYYY-MM-DD.csv`.
 */
export function formatCompletionExportFilename(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `synx-completions-${year}-${month}-${day}.csv`;
}

/**
 * Returns true when the CSV contains at least one data row beyond the header.
 */
export function hasCsvDataRows(csvText: string): boolean {
  const nonEmptyLines = csvText
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (nonEmptyLines.length <= 1) return false;
  return nonEmptyLines[0].trim().startsWith("id,");
}

/**
 * Fetches the authenticated user's completion log CSV from the API, writes it to
 * the cache directory, and opens the native Share Sheet (falling back to
 * clipboard copy when sharing is unavailable on the current platform).
 */
export async function exportCompletionsCsv(options?: {
  now?: Date;
}): Promise<ExportCompletionsResult> {
  try {
    const response = await callMobileApi<string>(
      API_ENDPOINTS.completions.export(),
      undefined,
      { responseType: "text" }
    );
    const csvText = typeof response.data === "string" ? response.data : "";

    if (!hasCsvDataRows(csvText)) {
      return {
        status: "empty",
        message: "No completed tasks to export yet.",
      };
    }

    const filename = formatCompletionExportFilename(options?.now);
    const canShare = await Sharing.isAvailableAsync();

    if (!canShare) {
      const copied = await Clipboard.setStringAsync(csvText);
      if (copied === false) {
        return {
          status: "error",
          message: "Sharing isn't available and couldn't copy to clipboard.",
        };
      }
      return { status: "copied", filename };
    }

    const file = new File(Paths.cache, filename);
    file.create({ overwrite: true });
    file.write(csvText);

    await Sharing.shareAsync(file.uri, {
      mimeType: "text/csv",
      dialogTitle: "Export completion log",
      UTI: "public.comma-separated-values-text",
    });

    return { status: "shared", filename, uri: file.uri };
  } catch (err) {
    return {
      status: "error",
      message: getErrorMessage(err, "Couldn't export completions"),
    };
  }
}
