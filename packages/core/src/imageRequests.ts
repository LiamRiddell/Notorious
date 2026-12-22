/**
 * @module
 * Pictures agents ask for, painted by the window (#660, ADR-0142). The core has no 2D canvas and
 * no fonts, so `board.clipboard.copy_image` asks the window showing the board: the request goes
 * out as `board.image.request` on the board's topic, which only a window showing that board
 * follows, and the window's `board.image.answer` settles it with the PNG or a refusal.
 *
 * The boundary: no window showing the board refuses at once (`no_board`), so nothing waits on a
 * window that is not there; a window that does not answer within IMAGE_ANSWER_TIMEOUT_MS is
 * refused the same way; at most MAX_WAITING_IMAGES wait at once, past which an agent is refused
 * `rate_limited`; closing the vault or quitting refuses every request still waiting. A
 * Mermaid diagram's drawing (#1263) passes the diagram interface's check again here, so one holding
 * a script or an outside address is refused `invalid` whatever the window says. An answer to
 * a request no longer waiting (one the window sends again after it resumed its events) changes
 * nothing.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Gateway
 *   participant Core as Core (image requests)
 *   participant Window
 *   Gateway->>Core: request(board, input)
 *   alt no window shows the board
 *     Core-->>Gateway: refused no_board
 *   else
 *     Core-->>Window: board.image.request
 *     Window->>Core: board.image.answer
 *     Core-->>Gateway: the picture, or the window's refusal
 *   end
 * ```
 */
import { CHECK_DIAGRAM_INPUT, COPY_IMAGE_BLOCKS_INPUT, IMAGE_SCALES } from "@notorious/commands";
import type { RenderOutcome } from "@notorious/mcp-gateway";
import {
  BOARD_ID_PATTERN,
  type ImageAnswer,
  type ImageRequest,
  MAX_PICTURE_BLOCKS,
  type RefusalCode,
  type RenderedDrawing,
} from "@notorious/protocol";
import { boardSvgProblem, drawnSvgProblem, MAX_BOARD_SVG } from "@notorious/diagrams";
import type { PictureFileType } from "@notorious/protocol/pictureTypes";
import { check } from "@notorious/validation";
import { CanceledError } from "@notorious/validation/errors";

/**
 * The render commands the window answers.
 */
export const COPY_IMAGE_COMMAND = "board.clipboard.copy_image";

/**
 * The agent command that answers the picture a person's Export board saves (#563).
 */
export const EXPORT_IMAGE_COMMAND = "board.export.image";

/**
 * The agent command that answers the PDF a person's Export board saves (#236).
 */
export const EXPORT_PDF_COMMAND = "board.export.pdf";

/**
 * The agent command that answers the SVG picture a person's Export board saves (#1735).
 */
export const EXPORT_SVG_COMMAND = "board.export.svg";

/**
 * The agent command that answers one Mermaid diagram as SVG, PNG or its source (#1263).
 */
export const EXPORT_DIAGRAM_COMMAND = "board.mermaid.export";

/**
 * The agent command that says whether a Mermaid source reads, answered by the window since only a
 * page draws a diagram (#1905, ADR-0466).
 */
export const CHECK_DIAGRAM_COMMAND = "board.mermaid.check";

/**
 * Why no picture is painted when no window shows the board.
 */
export const NO_WINDOW = "no window shows this board; the picture is painted by the window that " +
  "has it open";

/**
 * How long a request waits for the window before it is refused.
 */
export const IMAGE_ANSWER_TIMEOUT_MS = 30_000;

/**
 * The most requests that may wait at once.
 */
export const MAX_WAITING_IMAGES = 4;

/**
 * What the image requests need from the core.
 */
export interface ImageRequestHost {
  /**
   * Whether a window shows `board` now: the page follows its topic.
   */
  showing(board: string): boolean;
  /**
   * Sends a request to the window showing its board.
   */
  send(request: ImageRequest): void;
  newId(): string;
}

/**
 * A request waiting for the window.
 */
interface Waiting {
  readonly board: string;
  /**
   * Whether the request asked for the board's SVG, whose answer is read with the board's check.
   */
  readonly svg: boolean;
  readonly settle: (outcome: RenderOutcome) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * A refusal with its code and reason.
 */
function refusal(code: RefusalCode, message: string): RenderOutcome {
  return { ok: false, code, message };
}

/**
 * A drawing's size, as a file of text carries it.
 */
function size(drawing: { readonly width: number; readonly height: number }) {
  return { width: drawing.width, height: drawing.height };
}

/**
 * A drawing the window answered, as a file of text named `drawing.svg`, or refused `invalid` when
 * it holds a script, an event handler, an embedded page or an outside address (#1263). The window
 * checks every drawing before it sends one; the core reads it again, as everything from the page,
 * since the file it becomes is written into the person's folder and handed to agents.
 */
function drawnOutcome(drawing: RenderedDrawing): RenderOutcome {
  const problem = drawnSvgProblem(drawing.svg);
  if (problem !== null) return refusal("invalid", problem.message);
  return {
    ok: true,
    file: { name: "drawing.svg", mimeType: "image/svg+xml", text: drawing.svg, ...size(drawing) },
  };
}

/**
 * A board's SVG picture the window answered (#1735), as a file of text named `board.svg`, or
 * refused `invalid` when it holds anything but drawing and embedded pictures. The window checks
 * it before it sends it; the core reads it again, since the file it becomes is written into the
 * person's folder and handed to agents.
 */
function boardSvgOutcome(drawing: RenderedDrawing): RenderOutcome {
  if (drawing.svg.length > MAX_BOARD_SVG) {
    return refusal("too_large", "the SVG is past 16 MB; draw a smaller area");
  }
  const problem = boardSvgProblem(drawing.svg);
  if (problem !== null) return refusal("invalid", problem.message);
  return {
    ok: true,
    file: { name: "board.svg", mimeType: "image/svg+xml", text: drawing.svg, ...size(drawing) },
  };
}

/**
 * The error a picture request ends with when the person cancels the export.
 */
function canceledPicture(): CanceledError {
  return new CanceledError({ message: "The export was canceled" });
}

/**
 * What a picture request may add to the blocks, the scale and the look (#1735): a width in pixels
 * in place of a scale and a file type.
 */
export interface PaintExtra {
  readonly width?: number;
  readonly type?: PictureFileType;
  /**
   * Aborted when the person cancels the export: the request stops waiting, the window is told to
   * stop painting, and the call ends with a CanceledError.
   */
  readonly signal?: AbortSignal | null;
}

/**
 * The requests waiting for the window's pictures.
 */
export class ImageRequests {
  readonly #host: ImageRequestHost;
  readonly #timeoutMs: number;
  readonly #waiting = new Map<string, Waiting>();

  constructor(host: ImageRequestHost, timeoutMs = IMAGE_ANSWER_TIMEOUT_MS) {
    this.#host = host;
    this.#timeoutMs = timeoutMs;
  }

  /**
   * Whether a window shows `board` now, so a picture of it can be painted.
   */
  showing(board: string): boolean {
    return this.#host.showing(board);
  }

  /**
   * How many requests wait now.
   */
  get waiting(): number {
    return this.#waiting.size;
  }

  /**
   * The refusal for a command or an input no window would answer, or null when both read. Asked
   * before a render window is opened for them (#564), so a bad request opens nothing.
   */
  precheck(command: string, input: unknown): RenderOutcome | null {
    if (command === CHECK_DIAGRAM_COMMAND) {
      const source = check(CHECK_DIAGRAM_INPUT, input, "arguments");
      return source.ok
        ? null
        : refusal("invalid", `${source.problem.path} ${source.problem.message}`);
    }
    if (command !== COPY_IMAGE_COMMAND) {
      return refusal("invalid", "the window answers no such command");
    }
    const read = check(COPY_IMAGE_BLOCKS_INPUT, input, "arguments");
    return read.ok ? null : refusal("invalid", `${read.problem.path} ${read.problem.message}`);
  }

  /**
   * Asks the window showing `board` to answer render command `command` with `input`: the
   * picture it paints, or a refusal. The input is read again here, as everything from outside.
   * `visible` lists the only boards the reader may see; the window paints a board link card
   * pointing at any other as hidden (ADR-0072 addendum).
   */
  request(
    command: string,
    board: string,
    input: unknown,
    visible?: readonly string[],
    extra: PaintExtra = {},
  ): Promise<RenderOutcome> {
    // Everything that can be refused at once is, before any window is asked.
    // Only a document id can be a card's target, so only those are sent; the rest hide nothing.
    const only = visible === undefined
      ? undefined
      : [...new Set(visible)].filter((id) => BOARD_ID_PATTERN.test(id));
    if (only !== undefined && only.length > MAX_PICTURE_BLOCKS) {
      return Promise.resolve(
        refusal("invalid", "the agent may use too many boards to paint a picture"),
      );
    }
    const early = this.precheck(command, input);
    if (early !== null) return Promise.resolve(early);
    if (command === CHECK_DIAGRAM_COMMAND) return this.#requestCheck(board, input);
    const read = check(COPY_IMAGE_BLOCKS_INPUT, input, "arguments");
    if (!read.ok) return Promise.resolve(refusal("invalid", "the window answers no such input"));
    return this.#ask(board, {
      blocks: read.value.blocks,
      scale: read.value.scale ?? IMAGE_SCALES.default,
      ...(read.value.area === undefined ? {} : { area: read.value.area }),
      ...(read.value.theme === undefined ? {} : { theme: read.value.theme }),
      ...(read.value.background === undefined ? {} : { background: read.value.background }),
      ...(read.value.comments === true ? { comments: true } : {}),
      ...(extra.width === undefined ? {} : { width: extra.width }),
      ...(extra.type === undefined ? {} : { fileType: extra.type }),
      ...(only === undefined ? {} : { visible: only }),
    }, extra.signal ?? null);
  }

  /**
   * Asks the window showing `board` to draw `blocks` as one SVG (#1735), in `look`, of `area` only
   * when one is given: answered as a file of text named `board.svg`. Refused at once, as a
   * picture is, when no window shows the board or too many requests wait.
   */
  requestSvg(
    board: string,
    blocks: readonly string[],
    look: { readonly theme?: "light" | "dark"; readonly background?: "board" | "transparent" },
    area: ImageRequest["area"],
    visible?: readonly string[],
    signal: AbortSignal | null = null,
  ): Promise<RenderOutcome> {
    if (blocks.length < 1 || blocks.length > MAX_PICTURE_BLOCKS) {
      return Promise.resolve(refusal("invalid", "a picture names between 1 and 10,000 blocks"));
    }
    const only = visible === undefined
      ? undefined
      : [...new Set(visible)].filter((id) => BOARD_ID_PATTERN.test(id));
    return this.#ask(board, {
      blocks: [...blocks],
      scale: 1,
      answer: "svg",
      ...look,
      ...(area === undefined ? {} : { area }),
      ...(only === undefined ? {} : { visible: only }),
    }, signal);
  }

  /**
   * Sends the request to the window showing the board and waits for its answer or the timer.
   */
  #ask(
    board: string,
    fields: Omit<ImageRequest, "request" | "board">,
    signal: AbortSignal | null = null,
  ): Promise<RenderOutcome> {
    if (signal?.aborted === true) return Promise.reject(canceledPicture());
    if (!this.#host.showing(board)) {
      return Promise.resolve(refusal(
        "no_board",
        `no window shows board ${board}; the picture is painted by the window that has it open`,
      ));
    }
    if (this.#waiting.size >= MAX_WAITING_IMAGES) {
      return Promise.resolve(refusal(
        "rate_limited",
        `${MAX_WAITING_IMAGES} pictures are being painted; ask again once one is answered`,
      ));
    }
    // The request waits for the window's answer or the timer, whichever comes first.
    const request: ImageRequest = { request: this.#host.newId(), board, ...fields };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.#expire(request.request), this.#timeoutMs);
      // A canceled export stops waiting and tells the window to stop painting (#1735). Only a
      // request still waiting is stopped: one already answered, timed out or settled is left, so a
      // cancel after many pages sends one message, not one for every page.
      const onAbort = () => {
        if (!this.#waiting.delete(request.request)) return;
        clearTimeout(timer);
        this.#host.send({
          request: this.#host.newId(),
          board,
          blocks: [],
          scale: 1,
          answer: "cancel",
          cancels: request.request,
        });
        reject(canceledPicture());
      };
      // However the request ends, its listener leaves the signal, so a 500 page PDF holds none.
      const settle = (outcome: RenderOutcome) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(outcome);
      };
      this.#waiting.set(request.request, { board, svg: fields.answer === "svg", settle, timer });
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#host.send(request);
    });
  }

  /**
   * Asks the window showing `board` to read Mermaid source `input.source` (#1905): answered as the
   * type of diagram it opens with and the problems the window found, none when it reads. The
   * source was read by `precheck`, and is read again here as everything from outside; it names no
   * block and places nothing.
   */
  async #requestCheck(board: string, input: unknown): Promise<RenderOutcome> {
    const read = check(CHECK_DIAGRAM_INPUT, input, "arguments");
    if (!read.ok) return refusal("invalid", "the window answers no such input");
    return await this.#ask(board, {
      blocks: [],
      scale: 1,
      answer: "check",
      source: read.value.source,
    });
  }

  /**
   * Asks the window showing `board` for a preview picture of `blocks` in `theme` (#160): the
   * window chooses the scale so the longest side is a preview's size. Refused at once, as a
   * picture is, when no window shows the board or too many pictures wait.
   */
  requestPreview(
    board: string,
    blocks: readonly string[],
    theme: "light" | "dark",
    shrink = 0,
  ): Promise<RenderOutcome> {
    if (blocks.length < 1 || blocks.length > MAX_PICTURE_BLOCKS) {
      return Promise.resolve(refusal("invalid", "a preview names between 1 and 10,000 blocks"));
    }
    return this.#ask(board, { blocks: [...blocks], scale: 1, theme, preview: shrink });
  }

  /**
   * Asks the window showing `board` for the drawing of Mermaid diagram `block` as SVG, in `theme`
   * or the one on screen (#1263): answered as a file of text named `drawing.svg`, which the caller
   * names again. Refused at once, as a picture is, when no window shows the board or too many
   * requests wait.
   */
  requestDrawing(
    board: string,
    block: string,
    theme: "light" | "dark" | null,
  ): Promise<RenderOutcome> {
    return this.#ask(board, {
      blocks: [block],
      scale: 1,
      answer: "drawing",
      ...(theme === null ? {} : { theme }),
    });
  }

  /**
   * The window's answer. Answers whether it settled a request: false for one no longer waiting.
   * An answer with more than one of a picture, a drawing (#1263) and a refusal, or none, refuses
   * the request `invalid`.
   */
  answer(answer: ImageAnswer): boolean {
    const waiting = this.#waiting.get(answer.request);
    if (waiting === undefined) return false;
    const { image, drawing, check: checked, refusal: refused } = answer;
    const given = [image !== null, drawing !== undefined, checked !== undefined, refused !== null]
      .filter(Boolean);
    if (given.length !== 1) {
      this.#settle(answer.request, refusal("invalid", "the window answered no picture"));
    } else if (image !== null) this.#settle(answer.request, { ok: true, image });
    else if (drawing !== undefined) {
      this.#settle(
        answer.request,
        waiting.svg ? boardSvgOutcome(drawing) : drawnOutcome(drawing),
      );
    } else if (checked !== undefined) this.#settle(answer.request, { ok: true, check: checked });
    else if (refused !== null) {
      this.#settle(answer.request, refusal(refused.code, refused.message));
    }
    return true;
  }

  /**
   * Refuses every request still waiting, as closing the vault or quitting does.
   */
  refuseAll(message: string): void {
    for (const id of [...this.#waiting.keys()]) this.#settle(id, refusal("no_board", message));
  }

  /**
   * Refuses the requests waiting for pictures of `boards`, as one window closing does, leaving
   * the requests for every other window's boards to be answered.
   */
  refuseBoards(boards: ReadonlySet<string>, message: string): void {
    for (const [id, waiting] of [...this.#waiting]) {
      if (boards.has(waiting.board)) this.#settle(id, refusal("no_board", message));
    }
  }

  /**
   * Refuses a request the window did not answer in time.
   */
  #expire(id: string): void {
    const seconds = Math.round(this.#timeoutMs / 1000);
    this.#settle(id, refusal("no_board", `the window did not paint the picture in ${seconds} s`));
  }

  #settle(id: string, outcome: RenderOutcome): void {
    const waiting = this.#waiting.get(id);
    if (waiting === undefined) return;
    clearTimeout(waiting.timer);
    this.#waiting.delete(id);
    waiting.settle(outcome);
  }
}
