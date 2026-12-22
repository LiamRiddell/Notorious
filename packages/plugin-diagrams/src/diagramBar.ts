/**
 * @module
 * The Mermaid diagram's own part of its context toolbar (#1905, diagram.md section 6): slot 1,
 * Edit source (Enter) and Export, whose choices are its three exports. The shared slots follow in
 * the view: Fold, Align, Group and Lock. Every control runs a command, so each is one undo step
 * where it changes the board and is an agent's tool where the command is.
 */
import {
  type ControlChoice,
  type EditRequest,
  SECTION_ORDER,
  type SelectionView,
  type ToolbarControl,
  type ToolbarSection,
} from "@notorious/app/plugin";
import { worded } from "./diagramsWords.ts";

/**
 * The diagram's source with the caret at its end.
 */
export const SOURCE_AT_END: EditRequest = Object.freeze({ field: "text", entry: "end" });

/**
 * Editing the one selected diagram's source where it sits, as Enter does. A selection of several
 * shows it dimmed, asking for one block.
 */
export const EDIT_SOURCE_SECTION: ToolbarSection = Object.freeze({
  id: "edit-source",
  order: SECTION_ORDER.name,
  priority: 12,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("mermaid.editSource", {
      id: "edit-source",
      kind: "button",
      icon: "pencil",
      shortcut: "Enter",
      action: Object.freeze({ edit: SOURCE_AT_END }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * One export choice: a row that opens the export dialog on the selected diagrams in `format`, so
 * nothing is saved until the person chooses where.
 */
function exportChoice(
  words: "mermaid.exportSvg" | "mermaid.exportPng" | "mermaid.exportSource",
  format: "svg" | "png" | "mmd",
): ControlChoice {
  return worded<ControlChoice>(words, {
    id: `export.${format}`,
    icon: "download",
    command: "app.export.open",
    inputs: (_selection: SelectionView) => [{ format }],
  });
}

/**
 * Export: a menu of the diagram's drawing as SVG, a picture of its card as PNG, and its Mermaid
 * source.
 */
export const EXPORT_SECTION: ToolbarSection = Object.freeze({
  id: "mermaid-export",
  order: SECTION_ORDER.format,
  priority: 30,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("mermaid.export", {
      id: "mermaid-export",
      kind: "menu",
      icon: "download",
      action: Object.freeze({
        choices: Object.freeze([
          exportChoice("mermaid.exportSvg", "svg"),
          exportChoice("mermaid.exportPng", "png"),
          exportChoice("mermaid.exportSource", "mmd"),
        ]),
        shows: "icon",
      }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});
