/**
 * @module
 * The page's side of the last style (#200, ADR-0195): the style a person last set for each kind
 * on this board, and for lines, which the next block of that kind they add and the next line
 * they draw take. A style set through a toolbar or a popover is remembered field by field for
 * every kind it reached; selecting one line alone remembers its whole style, as the reference
 * whiteboard does; Reset default style forgets a kind; Set as default keeps a line's whole style.
 * The core keeps it in the app data folder per board (`app.board.style.*`), never in the vault, so
 * agents' adds and other people's boards never see it. Undo changes nothing here: only a person's
 * choice does.
 *
 * Each kind's remembered style is read through the kind's own style reader, so a font or color
 * this build does not know reads as the kind's default. A shape's outline is the shape tool's to
 * choose, never remembered.
 *
 * ```mermaid
 * flowchart LR
 *   SET["A style set: board.block.style"] -->|"rememberBlocks"| MEMORY["This board's last styles"]
 *   LINE["A line selected alone or restyled"] -->|"rememberLine"| MEMORY
 *   MEMORY -->|"app.board.style.remember"| CORE["App data: lastStyle.b<board>"]
 *   MEMORY -->|"blockStyle, lineStyle"| NEW["The next block or line the person adds"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import {
  allowsValue,
  blockDefinition,
  type BlockStyle,
  CONNECTOR_STYLE_FIELDS,
  type ConnectorStyle,
  declarationOf,
  plainConnectorStyle,
  readStyle,
} from "@notorious/model/blocks";
import { LAST_STYLES_ANSWER, type LastStyle, type LastStyles } from "@notorious/protocol";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import { BridgeError } from "./bridge.ts";
import type { CommandCall } from "./edits.ts";
import type { CommandBridge } from "./myColors.ts";

/**
 * The kind lines are remembered under.
 */
export const LINE_KIND = "connector";

/**
 * Kinds whose new blocks never take a remembered style: a pen's line takes the pen's choice.
 */
const UNREMEMBERED = new Set(["stroke"]);

/**
 * Style fields a new block never takes from memory: a shape's outline is the tool's choice.
 */
const TOOL_FIELDS = new Set(["shape"]);

/**
 * No style.
 */
const NONE: Readonly<Record<string, never>> = Object.freeze({});

/**
 * Where the memory reaches the core: a bridge when the board is open in the app, none in a test
 * that keeps it on the page alone.
 */
export type LastStyleBridge = () => CommandBridge | null;

/**
 * The fields of `patch` a kind keeps, with null taking a field out, applied to `kept`.
 */
function patchedFields(
  kept: LastStyle | undefined,
  patch: Readonly<Record<string, unknown>>,
  takes: (field: string, value: unknown) => boolean,
): Record<string, string | number | boolean> {
  const next: Record<string, string | number | boolean> = { ...kept };
  for (const [field, value] of Object.entries(patch)) {
    if (value === null) delete next[field];
    else if (
      (typeof value === "string" || typeof value === "number" || typeof value === "boolean") &&
      takes(field, value)
    ) next[field] = value;
  }
  return next;
}

/**
 * Whether two kept styles hold the same fields at the same values.
 */
function sameStyle(one: LastStyle | undefined, other: LastStyle): boolean {
  const left = Object.entries(one ?? NONE);
  return left.length === Object.keys(other).length &&
    left.every(([field, value]) => Object.hasOwn(other, field) && other[field] === value);
}

/**
 * One board's last styles, read when the board opens and changed as the person styles things.
 */
export class LastStyleMemory {
  readonly #bridge: LastStyleBridge;
  readonly #say: (message: BoardMessage) => void;
  #board: string | null = null;
  #styles: LastStyles = NONE;

  constructor(bridge: LastStyleBridge, say: (message: BoardMessage) => void) {
    this.#bridge = bridge;
    this.#say = say;
  }

  /**
   * Reads board `board`'s last styles from the core; until they arrive, and for a board with
   * none, every kind takes its own style.
   */
  async load(board: string): Promise<void> {
    this.#board = board;
    this.#styles = NONE;
    const bridge = this.#bridge();
    if (bridge === null) return;
    try {
      const answer = await bridge.command("app.board.style.read", { board }, LAST_STYLES_ANSWER);
      // A board switched while the answer was on its way keeps the newer board's.
      if (this.#board === board) this.#styles = answer.styles;
    } catch (error) {
      // A memory that cannot be read leaves every kind its own style.
      ignoreExpected(error, BridgeError, FormatError);
    }
  }

  /**
   * The style a new block of `kind` takes from memory: the fields its kind takes, at values it
   * allows, none for a kind never styled here.
   */
  blockStyle(kind: string): BlockStyle {
    const definition = blockDefinition(kind);
    const kept = Object.hasOwn(this.#styles, kind) ? this.#styles[kind] : undefined;
    if (definition === undefined || kept === undefined || UNREMEMBERED.has(kind)) return NONE;
    const read = readStyle(definition, kept);
    return Object.freeze(
      Object.fromEntries(Object.entries(read).filter(([field]) => !TOOL_FIELDS.has(field))),
    );
  }

  /**
   * The style a new line takes from memory: none until a line was styled or selected here.
   */
  lineStyle(): ConnectorStyle {
    const kept = Object.hasOwn(this.#styles, LINE_KIND) ? this.#styles[LINE_KIND] : undefined;
    return kept === undefined ? NONE : plainConnectorStyle(kept);
  }

  /**
   * Remembers the fields of `patch` each of `kinds` takes, a null taking a field out.
   */
  rememberBlocks(kinds: Iterable<string>, patch: Readonly<Record<string, unknown>>): void {
    for (const kind of new Set(kinds)) {
      const definition = blockDefinition(kind);
      if (definition === undefined || UNREMEMBERED.has(kind)) continue;
      const kept = Object.hasOwn(this.#styles, kind) ? this.#styles[kind] : undefined;
      const next = patchedFields(kept, patch, (field, value) => {
        const declaration = declarationOf(definition.style, field);
        return !TOOL_FIELDS.has(field) && declaration !== undefined &&
          allowsValue(declaration, value);
      });
      this.#keep(kind, next);
    }
  }

  /**
   * Remembers the line style fields of `patch`, a null taking a field out.
   */
  rememberLine(patch: Readonly<Record<string, unknown>>): void {
    const kept = Object.hasOwn(this.#styles, LINE_KIND) ? this.#styles[LINE_KIND] : undefined;
    const next = patchedFields(
      kept,
      patch,
      (field, value) =>
        CONNECTOR_STYLE_FIELDS.some((name) => name === field) &&
        Object.hasOwn(plainConnectorStyle({ [field]: value }), field),
    );
    this.#keep(LINE_KIND, next);
  }

  /**
   * Remembers `style` as the whole line style: a line selected alone, or Set as default.
   */
  setLine(style: ConnectorStyle): void {
    this.#keep(LINE_KIND, { ...plainConnectorStyle(style) });
  }

  /**
   * Forgets `kind`'s style, so its next block takes its own again: Reset default style.
   */
  forget(kind: string): void {
    if (!Object.hasOwn(this.#styles, kind)) return;
    this.#styles = Object.freeze(
      Object.fromEntries(Object.entries(this.#styles).filter(([name]) => name !== kind)),
    );
    this.#send("app.board.style.forget", { kind });
  }

  /**
   * Whether a kind has a remembered style on this board.
   */
  remembers(kind: string): boolean {
    return Object.hasOwn(this.#styles, kind);
  }

  /**
   * Keeps `style` for `kind` here at once and in the core, when it changed.
   */
  #keep(kind: string, style: Record<string, string | number | boolean>): void {
    const kept = Object.hasOwn(this.#styles, kind) ? this.#styles[kind] : undefined;
    if (sameStyle(kept, style)) return;
    if (Object.keys(style).length === 0) {
      this.forget(kind);
      return;
    }
    this.#styles = Object.freeze({ ...this.#styles, [kind]: Object.freeze(style) });
    this.#send("app.board.style.remember", { kind, style });
  }

  /**
   * Sends one change to the core for this board; a refusal is said, and the page keeps its own.
   */
  #send(command: string, input: Readonly<Record<string, unknown>>): void {
    const bridge = this.#bridge();
    const board = this.#board;
    if (bridge === null || board === null) return;
    void bridge.command(command, { board, ...input }, LAST_STYLES_ANSWER).catch(
      (error: unknown) =>
        this.#say(failure(error instanceof Error ? error.message : String(error))),
    );
  }
}

/**
 * The calls with every new line that sets no style of its own given `style`: the lines a person
 * draws take their last line style; a line given one keeps it.
 */
export function withLineStyle(
  calls: readonly CommandCall[],
  style: ConnectorStyle,
): readonly CommandCall[] {
  if (Object.keys(style).length === 0) return calls;
  return calls.map((call) => {
    if (call.command !== "board.connector.add" || Object.hasOwn(call.input, "style")) return call;
    return { ...call, input: { ...call.input, style } };
  });
}

/**
 * What Reset default style and Set as default reach: the selection, the board's blocks and
 * lines, the memory, and the quiet notice.
 */
export interface DefaultStyleHost {
  readonly selection: readonly string[];
  readonly connectorSelection: readonly string[];
  block(id: string): { readonly kind: string } | undefined;
  connector(id: string): { readonly style?: ConnectorStyle | undefined } | undefined;
  readonly memory: Pick<LastStyleMemory, "forget" | "setLine">;
  notify(message: string): void;
}

/**
 * What Reset default style says once done.
 */
export const DEFAULT_STYLE_RESET = "New blocks of this kind take their own style again";

/**
 * What Set as default says once done.
 */
export const LINE_DEFAULT_SET = "New lines take this line's style";

/**
 * Reset default style (#200): forgets the last style of each selected kind, and of lines when
 * lines are selected, so the next one takes its own style again. False with nothing selected.
 */
export function resetDefaultStyle(host: DefaultStyleHost): boolean {
  const kinds = new Set(host.selection.flatMap((id) => host.block(id)?.kind ?? []));
  if (host.connectorSelection.length > 0) kinds.add(LINE_KIND);
  if (kinds.size === 0) return false;
  for (const kind of kinds) host.memory.forget(kind);
  host.notify(DEFAULT_STYLE_RESET);
  return true;
}

/**
 * Set as default (#200): the one selected line's whole style becomes the style new lines take.
 * False unless exactly one line, and nothing else, is selected.
 */
export function setDefaultLine(host: DefaultStyleHost): boolean {
  const [only] = host.connectorSelection;
  const line = only === undefined || host.connectorSelection.length !== 1 ||
      host.selection.length > 0
    ? undefined
    : host.connector(only);
  if (line === undefined) return false;
  host.memory.setLine(line.style ?? {});
  host.notify(LINE_DEFAULT_SET);
  return true;
}

/**
 * Lines chosen on the board: one line chosen alone, with no block, teaches its whole style to
 * the next line drawn, as the reference whiteboard's does (#200).
 */
export function linesChosen(
  memory: Pick<LastStyleMemory, "setLine">,
  ids: readonly string[],
  blocksSelected: number,
  connector: (id: string) => { readonly style?: ConnectorStyle | undefined } | undefined,
): void {
  const [only] = ids;
  if (only === undefined || ids.length !== 1 || blocksSelected > 0) return;
  const line = connector(only);
  if (line !== undefined) memory.setLine(line.style ?? {});
}
