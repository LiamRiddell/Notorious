/**
 * @module
 * The handlers of the export commands the page runs on the board shown (#236, #1735): Export board
 * opens the Export dialog, and Draw an area does what the dialog's button does, stepping it aside
 * to draw the part to export on the dimmed board (`drawAreaSession.ts`). Each reads its input
 * through the command's schema, so a bad one is refused before anything reaches the board. Neither
 * is offered to an agent: they drive the person's screen, and an agent exports a part of a board
 * with the `area` of `board.export.image`, `board.export.pdf` and `board.export.svg`.
 */
import { EXPORT_OPEN_INPUT } from "@notorious/commands";
import { canStartDrawArea, startDrawArea } from "./drawAreaSession.ts";
import type { ViewHandler } from "./pageCommands/pageCommandTypes.ts";

/**
 * The export commands' handlers, by name.
 */
export const EXPORT_VIEW_HANDLERS = {
  "app.export.open": {
    run: (input, port) => {
      const read = EXPORT_OPEN_INPUT.read(input, "input");
      if (read.format === undefined && read.blocks === undefined) return port.exportBoard();
      port.exportBoard({ blocks: read.blocks ?? null, format: read.format ?? "png" });
    },
  },
  "app.export.draw_area": {
    // Only an open Export dialog that can draw has an area to draw, and one session at a time.
    run: () => void startDrawArea(),
    available: () => canStartDrawArea(),
  },
} as const satisfies Readonly<Record<string, ViewHandler>>;

/**
 * The names of the export commands the page handles here.
 */
export type ExportViewCommandName = keyof typeof EXPORT_VIEW_HANDLERS;
