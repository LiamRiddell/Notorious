/**
 * @module
 * What Home does with an Export dialog's request (#1735): a board, a project or the vault written
 * as JSON Canvas, Markdown or CSV by the core. A picture, a PDF, the diagrams or a backup of the
 * vault are made from the board on screen, so a request for one here is refused in plain words.
 */
import type { ExportFormat } from "@notorious/protocol";
import { NotSupportedError } from "@notorious/validation/errors";
import type { ExportOutcome, ExportRequest } from "./exportDialog.tsx";
import type { ExportScope } from "./vaultHome/homeHelpers.ts";

/**
 * Why a picture, a PDF, the diagrams or a vault backup are refused where no board is on screen.
 */
export const ONLY_FROM_THE_BOARD =
  "A picture, a PDF, a diagram or a backup of the vault is made from a board on screen. Open the board, then export it.";

/**
 * Writes `scope` as the request's format, or refuses a format only a board on screen makes.
 */
export function homeExport(
  scope: ExportScope,
  request: ExportRequest,
  write: (
    scope: ExportScope,
    format: ExportFormat,
    folder: string,
    fileName: string | null,
  ) => Promise<ExportOutcome>,
): Promise<ExportOutcome> {
  const format = request.format;
  if (format !== "canvas" && format !== "markdown" && format !== "csv") {
    // The message is English, for the log; the dialog says it in a person's words around it.
    return Promise.reject(
      new NotSupportedError({ message: ONLY_FROM_THE_BOARD, part: "page" }),
    );
  }
  return write(scope, format, request.folder, request.fileName);
}
