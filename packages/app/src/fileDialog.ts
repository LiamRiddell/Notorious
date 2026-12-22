/// <reference lib="dom" />
/**
 * @module
 * The system's Open dialog for a plugin's board editor (ADR-0400): a hidden file field is put on
 * the page for one choice, clicked, and taken away once the person chose or canceled, so the board's
 * screen keeps no field for each use. What `accept` lists only narrows the dialog; what is chosen
 * is still read by its bytes, and kept or refused by the core.
 */
import type { FileChoice, FileSource } from "./plugins/boardFiles.ts";

/**
 * Opens Windows' Open dialog for `choice`: the files chosen, or none when the person canceled or
 * the page has no document to show it from.
 */
export function chooseFiles(choice: FileChoice): Promise<readonly FileSource[]> {
  if (typeof document === "undefined") return Promise.resolve([]);
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = choice.multiple;
    input.accept = choice.accept;
    input.hidden = true;
    const done = (files: readonly FileSource[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => done([...(input.files ?? [])]), { once: true });
    input.addEventListener("cancel", () => done([]), { once: true });
    // On the page while the dialog is open, so the field is not let go before it answers.
    document.body.append(input);
    input.click();
  });
}
