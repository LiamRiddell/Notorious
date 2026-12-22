/**
 * @module
 * The diagrams plugin's part of one open board (ADR-0364): what Copy source (#1905) reads. It
 * writes the Mermaid source of the selected diagrams, or of the one named, to the system
 * clipboard as plain text, a blank line between diagrams, and says what came of it in the board's
 * status line: the source is copied, the clipboard refused, or no diagram is selected. The source
 * is written exactly as stored, never changed and never read as markup.
 */
import { failure } from "@notorious/app/plugin";
import {
  type BoardPart,
  type BoardPartHost,
  copyText,
  pageClipboard,
  type PluginHandler,
  type PluginPort,
} from "@notorious/app/plugin";
import { blockDefinition } from "@notorious/model/blocks";
import { translate } from "./diagramsWords.ts";

/**
 * Whether `text` is something to copy: a source with more than space in it.
 */
function copyable(text: string | undefined): text is string {
  return text !== undefined && text.trim() !== "";
}

/**
 * The diagrams plugin's part of a board.
 */
export class DiagramsBoardPart implements BoardPart {
  readonly #host: BoardPartHost;

  constructor(host: BoardPartHost) {
    this.#host = host;
  }

  /**
   * The part keeps nothing open, so closing it frees nothing.
   */
  close(): void {}

  /**
   * Copies the source of the diagram `id`, or of every selected diagram when none is named, as
   * plain text. Answers whether it copied, saying why when it did not.
   */
  async copySource(id?: string): Promise<boolean> {
    const named = id === undefined ? this.#host.selection() : [id];
    const diagrams = new Set(
      this.#host.blocks().filter((block) => blockDefinition(block.kind)?.fields.diagram === true)
        .map((block) => block.id),
    );
    const sources = named.filter((each) => diagrams.has(each)).map((each) =>
      this.#host.blockText?.(each)?.text
    ).filter(copyable);
    if (sources.length === 0) {
      this.#host.say(failure(translate("mermaid.noSource")));
      return false;
    }
    const outcome = await copyText(pageClipboard(), sources.join("\n\n"));
    this.#host.say(
      outcome === "copied"
        ? translate("mermaid.copiedSource")
        : failure(translate("mermaid.copyRefused")),
    );
    return outcome === "copied";
  }
}

/**
 * Makes the diagrams plugin's part for one open board.
 */
export function diagramsBoardPart(host: BoardPartHost): DiagramsBoardPart {
  return new DiagramsBoardPart(host);
}

/**
 * `app.mermaid.copy_source`: copies the selected diagrams' source; with no diagrams part on the
 * board it does nothing.
 */
function copySource(_: unknown, port: PluginPort): void {
  const part = port.part("diagrams");
  if (part instanceof DiagramsBoardPart) void part.copySource();
}

/**
 * The diagrams plugin's view commands' handlers, by name.
 */
export const DIAGRAMS_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.mermaid.copy_source": { run: copySource },
});
