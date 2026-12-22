/**
 * @module
 * What the gateway needs to answer a render command (#660, ADR-0142): a picture of blocks that the
 * window showing the board paints, since neither the gateway nor the core can paint. The runner
 * the core gives asks that window and answers its PNG, or a refusal: `no_board` when no window
 * shows the board or the window did not answer in time, `missing` when none of the blocks is on
 * it, `too_large` past 16 MB.
 *
 * An agent is answered the picture as MCP image content, with its size in `structuredContent`
 * and a sentence saying what it shows.
 */
import type { ImageAnswer, RefusalCode, RenderedImage } from "@notorious/protocol";
import type { ToolResult } from "./tools.ts";

/**
 * What the window found in a Mermaid source (#1905): the type of diagram it opens with and the
 * problems it found, none when the source reads.
 */
export type RenderedCheck = NonNullable<ImageAnswer["check"]>;

/**
 * What a render runner answers: the painted picture, or a refusal with its code and a reason.
 */
export type RenderOutcome =
  | { readonly ok: true; readonly image: RenderedImage }
  | { readonly ok: true; readonly document: RenderedDocument }
  | { readonly ok: true; readonly file: RenderedFile }
  | { readonly ok: true; readonly check: RenderedCheck }
  | { readonly ok: false; readonly code: RefusalCode; readonly message: string };

/**
 * A file of text a render command answers (#1263, ADR-0334): a Mermaid diagram's drawing as SVG,
 * with its size, or its source as a `.mmd` file. `name` is the file's own name, its extension
 * included.
 */
export interface RenderedFile {
  readonly name: string;
  readonly mimeType: "image/svg+xml" | "text/vnd.mermaid";
  readonly text: string;
  readonly width?: number;
  readonly height?: number;
}

/**
 * A sentence saying what a source check found: that it reads, with its type, or each problem with
 * its line and column when Mermaid names them.
 */
export function checkSentence(check: RenderedCheck): string {
  if (check.problems.length === 0) return `The source reads as a ${check.type}.`;
  const found = check.problems.map((problem) => {
    const place = problem.line === null
      ? ""
      : problem.column === null
      ? `line ${problem.line}: `
      : `line ${problem.line}, column ${problem.column}: `;
    return `${place}${problem.message}`;
  });
  return `The source does not read as a ${check.type}. ${found.join(" ")}`;
}

/**
 * A file of text in a tool's result, as MCP embedded resource content.
 */
export interface TextFileContent {
  readonly type: "resource";
  readonly resource: {
    readonly uri: string;
    readonly mimeType: RenderedFile["mimeType"];
    readonly text: string;
  };
}

/**
 * A sentence saying what a file of text is: a diagram's drawing and its size, or its source.
 */
export function fileSentence(file: Omit<RenderedFile, "text">): string {
  if (file.mimeType === "text/vnd.mermaid") {
    return `The Mermaid source of the diagram, ${file.name}.`;
  }
  const size = file.width === undefined || file.height === undefined
    ? ""
    : `, ${file.width} by ${file.height} pixels`;
  // The board's own picture (#1735) is told apart from a diagram's drawing by its name.
  const what = file.name === "board.svg" ? "The board drawn as SVG" : "The diagram drawn as SVG";
  return `${what}${size}, ${file.name}.`;
}

/**
 * A PDF a render command answers (#236): its bytes in base64, how many pages it has and how many
 * the window scaled down to fit.
 */
export interface RenderedDocument {
  readonly data: string;
  readonly pages: number;
  readonly scaledDown: number;
}

/**
 * A PDF in a tool's result, as MCP embedded resource content.
 */
export interface DocumentContent {
  readonly type: "resource";
  readonly resource: {
    readonly uri: string;
    readonly mimeType: "application/pdf";
    readonly blob: string;
  };
}

/**
 * A sentence saying what a PDF is: its pages, and how many were scaled down to fit.
 */
export function documentSentence(document: Omit<RenderedDocument, "data">): string {
  const pages = document.pages === 1 ? "A PDF of one page" : `A PDF of ${document.pages} pages`;
  if (document.scaledDown === 0) return `${pages}, a frame or the selection on each.`;
  return `${pages}; ${document.scaledDown} scaled down to fit 8,192 pixels.`;
}

/**
 * Asks the window showing `board` to answer render command `command` with `input` (read again by
 * whoever answers), for an agent working in `vault` (null when its scope names none). `visible` lists
 * the only boards the agent may use, and a board link card pointing at any other is painted as
 * hidden (ADR-0072 addendum); left out, every board is shown.
 */
export type RenderRunner = (
  command: string,
  board: string,
  input: unknown,
  vault: string | null,
  visible?: readonly string[],
) => Promise<RenderOutcome>;

/**
 * A picture in a tool's result, as MCP image content.
 */
export interface ImageContent {
  readonly type: "image";
  readonly data: string;
  readonly mimeType: "image/png" | "image/jpeg";
}

/**
 * A sentence saying what a picture is: its size in pixels, and that it was scaled down to fit
 * when it was.
 */
export function imageSentence(image: Omit<RenderedImage, "data">): string {
  const size = `A ${image.width} by ${image.height} pixel ${
    image.fileType === "jpg" ? "JPEG" : "PNG"
  }`;
  return image.scaledDown
    ? `${size}, scaled down to ${roundedScale(image.scale)} pixels a board unit to fit.`
    : `${size} at ${roundedScale(image.scale)} pixels a board unit.`;
}

/**
 * A scale to two decimal places, without trailing zeros.
 */
function roundedScale(scale: number): string {
  return String(Math.round(scale * 100) / 100);
}

/**
 * What a render command answers an agent: the picture, PDF, file of text or source check the
 * window made on `board`, as MCP content with a sentence saying what it is and its size or
 * structure. A file of text (a diagram's SVG or source, #1263) and a PDF (#236) are embedded
 * resources, a picture is image content, and a source check (#1905) is words and its structure.
 */
export function renderContent(
  board: string,
  outcome: Exclude<RenderOutcome, { readonly ok: false }>,
): ToolResult {
  // Each kind of answer is told apart by the field it holds: a file, a check, a PDF, else a PNG.
  if ("file" in outcome) {
    const { text, ...about } = outcome.file;
    const uri = `notorious://boards/${board}/${encodeURIComponent(about.name)}`;
    return {
      content: [{ type: "text", text: fileSentence(about) }],
      documents: [{ type: "resource", resource: { uri, mimeType: about.mimeType, text } }],
      structuredContent: about,
    };
  }
  if ("check" in outcome) {
    return {
      content: [{ type: "text", text: checkSentence(outcome.check) }],
      structuredContent: outcome.check,
    };
  }
  if ("document" in outcome) {
    const { data, ...pages } = outcome.document;
    const uri = `notorious://boards/${board}/export.pdf`;
    return {
      content: [{ type: "text", text: documentSentence(pages) }],
      documents: [{ type: "resource", resource: { uri, mimeType: "application/pdf", blob: data } }],
      structuredContent: pages,
    };
  }
  const { data, ...size } = outcome.image;
  return {
    content: [{ type: "text", text: imageSentence(size) }],
    images: [{
      type: "image",
      data,
      mimeType: outcome.image.fileType === "jpg" ? "image/jpeg" : "image/png",
    }],
    structuredContent: size,
  };
}
