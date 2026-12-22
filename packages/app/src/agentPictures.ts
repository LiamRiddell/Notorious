/**
 * @module
 * The window's side of a picture an agent asks for (#660, ADR-0142). The core sends
 * `board.image.request` on the topic of the board this window shows; the window paints the blocks
 * as Copy as image paints the selection (ADR-0098), at the scale asked, in the theme on screen,
 * and answers with `board.image.answer`: the PNG as base64 with its size, or a refusal. Nothing
 * reaches the system clipboard, which only a person's key press may write.
 *
 * The boundary: a request answered once is not painted again when the core sends it again after
 * the window resumed its events; none of the blocks drawn answers `missing`; a PNG past 16 MB of
 * base64 answers `too_large`; a page that cannot paint answers `invalid`. A request for a Mermaid
 * diagram's drawing (#1263) is answered with its SVG through the diagram interface, or refused
 * `missing` when the block is no diagram on this board and `invalid`, in Mermaid's words, when its
 * source cannot be drawn. A request to check a Mermaid source (#1905, ADR-0466) is answered by
 * drawing it and saying what Mermaid found, never placing it, whether or not the board has loaded.
 */
import { isExpected } from "@notorious/validation/errors";
import { unlessCoreFailed } from "./bridge.ts";
import {
  blocksBounds,
  type ImageSize,
  type ImageSource,
  type Rect,
  type SvgPicture,
} from "@notorious/canvas";
import type { PictureFileType } from "@notorious/protocol/pictureTypes";
import {
  IMAGE_REFUSALS,
  type ImageAnswer,
  type ImageRequest,
  MAX_RENDERED_IMAGE,
  type PICTURE_THEMES,
} from "@notorious/protocol";
import type { DiagramOutcome } from "@notorious/diagrams";
import { mermaidType } from "@notorious/model/blocks";
import { bytesToBase64 } from "./base64.ts";
import { previewScale } from "./boardPreview.ts";

/**
 * A theme a picture may be painted in, whatever the screen shows (#236).
 */
export type PictureTheme = (typeof PICTURE_THEMES)[number];

/**
 * How a picture is painted beyond a scale (#1735): its part of the board, its width in pixels and
 * its file type.
 */
export interface PaintAs {
  readonly scale: number;
  readonly width: number | null;
  readonly area: Rect | null;
  readonly type: PictureFileType;
  /**
   * Aborted when the person cancels the export: the painting stops and answers null.
   */
  readonly signal: AbortSignal | null;
}

/**
 * What answering a picture request needs from the board.
 */
export interface PicturePorts {
  /**
   * What the picture of blocks `ids` is painted from, with the comment pins when `comments`
   * asks for them (#208), or null with no board drawn.
   */
  source(
    ids: readonly string[],
    theme: PictureTheme | null,
    comments: boolean,
    visible: readonly string[] | null,
  ): ImageSource | null;
  /**
   * The PNG of `source` at `scale`, with its size, or null where the page cannot paint.
   */
  paint(
    source: ImageSource,
    scale: number,
    area: Rect | null,
    signal?: AbortSignal | null,
  ): Promise<{ readonly png: Blob; readonly size: ImageSize } | null>;
  /**
   * A PNG or a JPEG of `source` of `area` (#1735): at `scale`, or `width` pixels across in place of
   * one, or null where the page cannot paint it. The ports of a test may leave it out, which
   * refuses every JPEG and every picture of a width `invalid`.
   */
  paintAs?(
    source: ImageSource,
    options: PaintAs,
  ): Promise<{ readonly png: Blob; readonly size: ImageSize } | null>;
  /**
   * `source` drawn as one SVG of `area` (#1735), `too_large` past what a document holds, or null
   * where the page cannot draw it. The ports of a test may leave it out, which refuses `invalid`.
   */
  svg?(
    source: ImageSource,
    area: Rect | null,
    signal?: AbortSignal | null,
  ): Promise<SvgPicture | "too_large" | null>;
  /**
   * Sends the answer to the core.
   */
  answer(answer: ImageAnswer): Promise<unknown>;
  /**
   * The drawing of Mermaid diagram `id` as SVG in `theme`, or the one on screen (#1263), or null
   * when this board shows no such diagram. The ports of a test may leave it out, which answers
   * every drawing `missing`.
   */
  drawing?(id: string, theme: PictureTheme | null): Promise<DiagramOutcome | null>;
  /**
   * Draws Mermaid source that is on no block, to learn whether it reads (#1905), and answers what
   * Mermaid said. The ports of a test may leave it out, which refuses every check `invalid`.
   */
  check?(source: string): Promise<DiagramOutcome>;
  /**
   * Resolves true once the board is drawn in full and its fonts are loaded, false when it closes
   * first (#564). A board that is already loaded resolves at once; the ports of a test may leave
   * it out.
   */
  ready?(): Promise<boolean>;
}

/**
 * How long a picture waits for the board to finish loading before it is refused.
 */
export const READY_LIMIT_MS = 25_000;

/**
 * How many answered requests are remembered, so one sent again is not painted twice.
 */
export const REMEMBERED_REQUESTS = 64;

/**
 * Why a picture could not be made, by refusal code, in the words an agent reads.
 */
const REFUSED: Readonly<Record<(typeof IMAGE_REFUSALS)[number], string>> = Object.freeze({
  missing: "none of the blocks named is on the board",
  too_large: "the picture is past 16 MB; ask for fewer blocks or a lower scale",
  invalid: "this window could not paint the picture",
});

/**
 * How many times a picture past 16 MB is painted again, smaller, before it is refused.
 */
export const MAX_SHRINKS = 2;

/**
 * The share of its scale a picture past 16 MB is painted again at: a PNG's size follows its area,
 * so a share of 0.6 takes about a third off its pixels each time.
 */
export const SHRINK_STEP = 0.6;

/**
 * Answers the core's picture requests for the board this window shows.
 */
export class AgentPictures {
  readonly #ports: PicturePorts;
  readonly #answered: string[] = [];
  /**
   * The requests being painted, each with the controller a cancel from the Export dialog aborts.
   */
  readonly #running = new Map<string, AbortController>();

  constructor(ports: PicturePorts) {
    this.#ports = ports;
  }

  /**
   * Paints the picture `request` asks for and answers it; a request answered before is passed
   * over. A picture that fails to paint is refused, and a failure other than the platform's own
   * (a `DOMException`) is handed to the page's watchdog too. An answer the core cannot take is
   * left, and the agent is told when the request times out; any other failure to send it is
   * thrown on.
   */
  async answer(request: ImageRequest): Promise<void> {
    // A cancel (#1735) stops the painting of the request it names and is answered with nothing.
    if (request.answer === "cancel") {
      this.#running.get(request.cancels ?? "")?.abort();
      return;
    }
    if (this.#answered.includes(request.request)) return;
    this.#answered.push(request.request);
    if (this.#answered.length > REMEMBERED_REQUESTS) this.#answered.shift();
    this.#running.set(request.request, new AbortController());
    const answer = await this.#picture(request).catch((error: unknown) => {
      if (!isExpected(error, [DOMException])) reportError(error);
      return refusal(request, "invalid");
    }).finally(() => this.#running.delete(request.request));
    await this.#ports.answer(answer).catch((error) => unlessCoreFailed(error, undefined));
  }

  /**
   * Whether the board is drawn in full, waiting up to READY_LIMIT_MS for it to be.
   */
  async #loaded(): Promise<boolean> {
    const ready = this.#ports.ready;
    if (ready === undefined) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), READY_LIMIT_MS);
    });
    try {
      return await Promise.race([ready.call(this.#ports), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The answer to `request`: the picture, or why there is none.
   */
  async #picture(request: ImageRequest): Promise<ImageAnswer> {
    // A source is read by the diagram library alone, so it waits for no board.
    if (request.answer === "check") return await this.#check(request);
    // A board still loading is not painted half done: the picture waits for it (#564).
    if (!(await this.#loaded())) return refusal(request, "invalid", NOT_LOADED);
    if (request.answer === "drawing") return await this.#drawing(request);
    const found = this.#ports.source(
      request.blocks,
      request.theme ?? null,
      request.comments === true,
      request.visible ?? null,
    );
    if (found === null || found.blocks.length === 0) return refusal(request, "missing");
    // The look asked for (#236): a theme other than the screen's, or no background.
    const source = request.background === "transparent" ? { ...found, transparent: true } : found;
    if (request.answer === "svg") return await this.#svg(source, request);
    const done = await this.#paintSmallEnough(source, request);
    if (done === "invalid" || done === "too_large") return refusal(request, done);
    const { data, size, shrunk } = done;
    return {
      request: request.request,
      image: {
        data,
        width: size.width,
        height: size.height,
        scale: size.scale,
        scaledDown: size.scaledDown || shrunk,
        area: size.area,
        ...(request.fileType === "jpg" ? { fileType: "jpg" as const } : {}),
      },
      refusal: null,
    };
  }

  /**
   * The answer to a request for the blocks drawn as one SVG (#1735): the document and its size, or
   * why there is none. A window that cannot draw one refuses `invalid`, a document past 16 MB
   * `too_large`.
   */
  async #svg(source: ImageSource, request: ImageRequest): Promise<ImageAnswer> {
    const drawn = await this.#ports.svg?.(source, request.area ?? null, this.#signal(request)) ??
      null;
    if (drawn === null) return refusal(request, "invalid", "this window could not draw an SVG");
    if (drawn === "too_large" || drawn.svg.length > MAX_RENDERED_IMAGE) {
      return refusal(request, "too_large", "the SVG is past 16 MB; draw a smaller area");
    }
    const { svg, width, height } = drawn;
    return {
      request: request.request,
      image: null,
      drawing: { svg, width, height },
      refusal: null,
    };
  }

  /**
   * The answer to a request to check a Mermaid source (#1905): the type of diagram its first line
   * names and the problem Mermaid found with its line and column, none when it reads. A request
   * with no source, or in a window that cannot draw, is refused `invalid`.
   */
  async #check(request: ImageRequest): Promise<ImageAnswer> {
    const source = request.source;
    const outcome = source === undefined ? null : await this.#ports.check?.(source) ?? null;
    if (source === undefined || outcome === null) {
      return refusal(request, "invalid", "this window could not read the source");
    }
    return {
      request: request.request,
      image: null,
      check: {
        type: mermaidType(source),
        problems: outcome.ok ? [] : [outcome.problem],
      },
      refusal: null,
    };
  }

  /**
   * The answer to a request for one Mermaid diagram's drawing (#1263): its SVG and size, or why
   * there is none.
   */
  async #drawing(request: ImageRequest): Promise<ImageAnswer> {
    const [id] = request.blocks;
    const outcome = id === undefined || request.blocks.length !== 1
      ? null
      : await this.#ports.drawing?.(id, request.theme ?? null) ?? null;
    if (outcome === null) return refusal(request, "missing", NO_DIAGRAM);
    if (!outcome.ok) {
      // The place in the source, the column too when Mermaid named it (#1412).
      const { line, column } = outcome.problem;
      const place = line === null
        ? ""
        : column === null
        ? ` (line ${line})`
        : ` (line ${line}, column ${column})`;
      return refusal(request, "invalid", `${outcome.problem.message}${place}`.slice(0, 500));
    }
    const { svg, width, height } = outcome.diagram;
    if (svg.length > MAX_RENDERED_IMAGE) return refusal(request, "too_large");
    return {
      request: request.request,
      image: null,
      drawing: { svg, width, height },
      refusal: null,
    };
  }

  /**
   * Paints the picture, and when its PNG is past what an answer carries paints it again at
   * `SHRINK_STEP` of the scale it came out at, up to `MAX_SHRINKS` times, so a whole board of
   * 10,000 blocks is answered smaller (and said to be scaled down) instead of refused. A tile of a
   * larger page (an `area`) keeps its scale, since its page is laid out from it, and is refused.
   */
  async #paintSmallEnough(
    source: ImageSource,
    request: ImageRequest,
  ): Promise<{ data: string; size: ImageSize; shrunk: boolean } | "invalid" | "too_large"> {
    // A board preview is painted at the scale that makes its longest side the preview's size.
    const bounds = request.preview === undefined ? null : blocksBounds(source.blocks);
    let scale = bounds === null ? request.scale : previewScale(bounds, request.preview);
    // A width asked for names the first painting only; a painting made smaller is made by scale.
    let width = request.width ?? null;
    for (let shrinks = 0; shrinks <= MAX_SHRINKS; shrinks++) {
      const painted = await this.#paint(source, request, scale, width);
      if (painted === null) return "invalid";
      const data = bytesToBase64(new Uint8Array(await painted.png.arrayBuffer()));
      if (data.length <= MAX_RENDERED_IMAGE) {
        return { data, size: painted.size, shrunk: shrinks > 0 };
      }
      if (request.area !== undefined) break;
      scale = painted.size.scale * SHRINK_STEP;
      width = null;
    }
    return "too_large";
  }

  /**
   * The signal a cancel of `request` aborts, or null for a request not being painted.
   */
  #signal(request: ImageRequest): AbortSignal | null {
    return this.#running.get(request.request)?.signal ?? null;
  }

  /**
   * One painting of `source`: a plain PNG through the page's usual port, or a JPEG, a picture of a
   * width, in other words anything of #1735, through the port that takes the options.
   */
  async #paint(
    source: ImageSource,
    request: ImageRequest,
    scale: number,
    width: number | null,
  ): Promise<{ readonly png: Blob; readonly size: ImageSize } | null> {
    const type = request.fileType ?? "png";
    const signal = this.#signal(request);
    if (type === "png" && width === null) {
      return await this.#ports.paint(source, scale, request.area ?? null, signal);
    }
    const options = { scale, width, area: request.area ?? null, type, signal };
    return await this.#ports.paintAs?.(source, options) ?? null;
  }
}

/**
 * Why a drawing is refused when the block asked for is no Mermaid diagram on this board.
 */
export const NO_DIAGRAM = "the block is not a Mermaid diagram on this board";

/**
 * Why a picture of a board that did not finish loading is refused.
 */
const NOT_LOADED = "the board did not finish loading in time";

/**
 * A refusal of `request` with `code` and its reason.
 */
function refusal(
  request: ImageRequest,
  code: (typeof IMAGE_REFUSALS)[number],
  message: string = REFUSED[code],
): ImageAnswer {
  return { request: request.request, image: null, refusal: { code, message } };
}
