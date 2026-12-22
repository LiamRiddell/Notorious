/**
 * @module
 * Exporting Mermaid diagrams (#1263, ADR-0334): each diagram's source as a `.mmd` file, which the
 * core writes from the board alone, and each one's drawing as an `.svg` file, which the window
 * showing the board draws through the diagram interface, as it paints a PNG. The files go through
 * the export worker fenced to the folder the person chose, like every export, and nothing there is
 * replaced. `board.mermaid.export` answers an agent the same file without writing one.
 *
 * ```mermaid
 * flowchart LR
 *   BOARD["The board's blocks"] --> PICK["diagramsAmong: the Mermaid diagrams named"]
 *   PICK -->|mmd| SOURCE["Its text, as it is"]
 *   PICK -->|svg| WINDOW["Window: board.image.request, answer drawing"]
 *   SOURCE & WINDOW --> WORKER["Export worker, fenced to the folder"]
 * ```
 */
import type { RenderedFile, RenderOutcome } from "@notorious/mcp-gateway";
import { safeFileName } from "@notorious/model";
import { blockDefinition, MERMAID_FILE_EXTENSION, mermaidType } from "@notorious/model/blocks";
import {
  type ExportProgressListener,
  type ExportResult,
  type SpaceProbe,
  writeFilesToFolder,
} from "./exportThread.ts";
import { PictureRefusal } from "./exportPicture.ts";

/**
 * What a diagram export reads of a block.
 */
export interface DiagramBlock {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
}

/**
 * A format one diagram is written in: its drawing, or its source.
 */
export type DiagramFileFormat = "svg" | "mmd";

/**
 * Whether a block is a diagram, by its kind's definition, never its name.
 */
export function isDiagram(block: Pick<DiagramBlock, "kind">): boolean {
  return blockDefinition(block.kind)?.fields.diagram === true;
}

/**
 * The diagrams among `blocks` that `named` names, in the board's order, or every diagram on the
 * board when `named` is null. Refused `missing` by name when there is none.
 */
export function diagramsAmong<Block extends DiagramBlock>(
  blocks: readonly Block[],
  named: readonly string[] | null,
): Block[] {
  const wanted = named === null ? null : new Set(named);
  const found = blocks.filter((block) => isDiagram(block) && (wanted?.has(block.id) ?? true));
  if (found.length === 0) {
    throw new PictureRefusal(
      "missing",
      named === null
        ? "The board has no Mermaid diagram to export"
        : "None of the blocks named is a Mermaid diagram",
    );
  }
  return found;
}

/**
 * The file name each diagram is written under: the one the person typed for a single diagram when
 * it ends in the format's extension, else the diagram's type ("Sequence diagram.mmd"), made safe
 * for any system and numbered when two would share it.
 */
export function diagramFileNames(
  diagrams: readonly DiagramBlock[],
  format: DiagramFileFormat,
  requested: string | null,
): string[] {
  const extension = format === "svg" ? ".svg" : MERMAID_FILE_EXTENSION;
  if (diagrams.length === 1 && requested !== null && requested.toLowerCase().endsWith(extension)) {
    return [requested];
  }
  const taken = new Set<string>();
  return diagrams.map((diagram) => safeFileName(mermaidType(diagram.text), extension, taken));
}

/**
 * A diagram's source as the file an agent is answered.
 */
export function sourceFile(diagram: DiagramBlock, name: string): RenderedFile {
  return { name, mimeType: "text/vnd.mermaid", text: diagram.text };
}

/**
 * The drawing a window answered as the file an agent is answered, or a PictureRefusal naming why
 * there is none: the window's own refusal, or an answer that is no drawing.
 */
export function drawnFile(outcome: RenderOutcome, name: string): RenderedFile {
  if (!outcome.ok) throw new PictureRefusal(outcome.code, outcome.message);
  if (!("file" in outcome) || outcome.file.mimeType !== "image/svg+xml") {
    throw new PictureRefusal("invalid", "The window answered no drawing");
  }
  return { ...outcome.file, name };
}

/**
 * What writing a board's diagrams needs.
 */
export interface DiagramExport {
  readonly folder: string;
  readonly fileName: string | null;
  readonly diagrams: readonly DiagramBlock[];
  readonly format: DiagramFileFormat;
  /**
   * Asks the window showing the board for one diagram's drawing as SVG.
   */
  readonly draw: (id: string) => Promise<RenderOutcome>;
  readonly progress?: ExportProgressListener;
  readonly space?: SpaceProbe;
}

/**
 * Writes each diagram's source, or its drawing as the window draws it, into `folder` without
 * replacing anything there. A drawing the window refuses (a source Mermaid cannot draw) refuses
 * the export by name before anything is written.
 */
export async function exportDiagramsToFolder(request: DiagramExport): Promise<ExportResult> {
  const names = diagramFileNames(request.diagrams, request.format, request.fileName);
  const files: { readonly name: string; readonly text: string }[] = [];
  for (const [index, diagram] of request.diagrams.entries()) {
    const name = names[index] ?? `Diagram ${index + 1}${MERMAID_FILE_EXTENSION}`;
    const file = request.format === "mmd"
      ? sourceFile(diagram, name)
      : drawnFile(await request.draw(diagram.id), name);
    files.push({ name: file.name, text: file.text });
  }
  return await writeFilesToFolder(
    files,
    request.folder,
    request.progress,
    request.space === undefined ? {} : { space: request.space },
  );
}

/**
 * What answering an agent's `board.mermaid.export` needs from the core.
 */
export interface DiagramAnswerPorts {
  /**
   * The board's blocks as stored.
   */
  blocks(): Promise<readonly DiagramBlock[]>;
  /**
   * Runs `run` once a window can draw the board, or answers its refusal (`no_board`).
   */
  painted(run: () => Promise<RenderOutcome>): Promise<RenderOutcome>;
  /**
   * Asks the window for one diagram's drawing as SVG.
   */
  drawing(id: string): Promise<RenderOutcome>;
  /**
   * Asks the window for a PNG of one block, as `board.export.image` paints it.
   */
  picture(id: string): Promise<RenderOutcome>;
}

/**
 * Answers an agent one Mermaid diagram (#1263): `mmd` its source from the board, with no window;
 * `svg` its drawing and `png` a picture of its card, each from the window showing the board. A
 * block not on the board is refused `missing`, one that is no diagram `invalid`.
 */
export async function answerDiagram(
  block: string,
  format: "svg" | "png" | "mmd",
  ports: DiagramAnswerPorts,
): Promise<RenderOutcome> {
  const found = (await ports.blocks()).find((each) => each.id === block);
  if (found === undefined) {
    return { ok: false, code: "missing", message: `no block ${block.slice(0, 64)} on the board` };
  }
  if (!isDiagram(found)) {
    return { ok: false, code: "invalid", message: "the block is not a Mermaid diagram" };
  }
  const [name = "Mermaid diagram.mmd"] = diagramFileNames(
    [found],
    format === "svg" ? "svg" : "mmd",
    null,
  );
  if (format === "mmd") return { ok: true, file: sourceFile(found, name) };
  if (format === "png") return await ports.painted(() => ports.picture(found.id));
  const drawn = await ports.painted(() => ports.drawing(found.id));
  return drawn.ok && "file" in drawn ? { ok: true, file: { ...drawn.file, name } } : drawn;
}
