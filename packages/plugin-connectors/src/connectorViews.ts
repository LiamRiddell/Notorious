/**
 * @module
 * The connectors plugin's commands that are not board edits (#1544, ADR-0393): its view commands,
 * which the page runs on the board's screen (`connectorHandlers.ts`), Set as default (#200), Add
 * text to a line (#67) and the style of the line being drawn (#515), and its read,
 * `board.connector.check`, which answers the rules `board.connector.add` holds a line to without
 * drawing it. They are data only, read by the core, the board worker and the page alike.
 */
import {
  type BoardRequest,
  boolean,
  CONNECTION_LIMITS_FIELD,
  CONNECTION_RULE_LIST,
  connectionAnswer,
  FIELDS,
  type KeyBinding,
  object,
  optional,
  type RequestAnswer,
  type RequestCommand,
  type Schema,
  type ViewCommand,
} from "@notorious/commands";
import type { VaultBoards } from "@notorious/model/blocks";
import { type BlocksMessage, CONNECTOR_STYLE } from "@notorious/protocol";

/**
 * The input of `app.line.label`: a new label, or the line's first one when left out (#67).
 */
export const LINE_LABEL_INPUT = object({
  add: optional(boolean("True for a new label at the next free place; false edits the first")),
});

/**
 * The input of `app.view.connector_preview_style`: the connector style the line being drawn takes
 * (#515), or none to draw it in the default style.
 */
export const CONNECTOR_PREVIEW_STYLE_INPUT = object({ style: optional(CONNECTOR_STYLE) });

/**
 * An input with no fields.
 */
const NOTHING = object({});

/**
 * Builds a view command from its parts, its name a literal type.
 */
function view<const Name extends string, Input>(
  name: Name,
  title: string,
  description: string,
  input: Schema<Input>,
  keys: readonly KeyBinding[] = [],
): ViewCommand<Input> & { readonly name: Name } {
  return {
    kind: "view",
    name,
    title,
    description,
    effect: "write",
    input,
    ...(keys.length === 0 ? {} : { keys }),
  };
}

/**
 * Builds a request command from its parts, its name a literal type.
 */
export function request<const Name extends string, Input>(
  name: Name,
  title: string,
  description: string,
  effect: "read" | "write",
  input: Schema<Input>,
  build: (input: Input) => BoardRequest,
  keys: readonly KeyBinding[] = [],
  answer?: (input: Input, reply: BlocksMessage, vault: VaultBoards) => RequestAnswer,
): RequestCommand<Input> & { readonly name: Name } {
  return {
    kind: "request",
    name,
    title,
    description,
    effect,
    input,
    request: build,
    ...(keys.length === 0 ? {} : { keys }),
    ...(answer === undefined ? {} : { answer }),
  };
}

/**
 * The connectors plugin's read, in the order the shared requests listed it.
 */
export const CONNECTOR_REQUEST_TABLE = [
  request(
    "board.connector.check",
    "Check a connection",
    "Checks a connection before it is drawn, as board.connector.add with `refuse` would: " +
      "from `from` to `to`, each a block id or a free point, against `rules` (all of them " +
      "unless named): self (from a block to itself), repeat (the first block already has a " +
      "connector to the second) and loop (a flow already runs from the second block back to " +
      "the first). `limits` also checks the most connectors a block may have: `outgoing` (the " +
      "first block already has that many leaving it, broken as outgoing_limit) and `incoming` " +
      "(the second already has that many arriving, incoming_limit). Answers `allowed` and `broken`, each rule it breaks with a sentence saying " +
      "how; a free end breaks none. Missing for a block the board does not hold. Nothing on " +
      "the board changes.",
    "read",
    object({
      from: FIELDS.end,
      to: FIELDS.end,
      rules: optional(CONNECTION_RULE_LIST),
      limits: optional(CONNECTION_LIMITS_FIELD),
    }),
    () => ({ type: "read", blocks: null }),
    [],
    (input, reply) => connectionAnswer(input, reply),
  ),
] as const;

/**
 * The connectors plugin's view commands, in the order the palette listed them.
 */
export const CONNECTOR_VIEW_TABLE = [
  view(
    "app.connector.set_default",
    "Set as default",
    "Makes the selected line's style the one every new line drawn on this board takes (#200). " +
      "Kept on this device only.",
    NOTHING,
  ),
  view(
    "app.line.label",
    "Add text to a line",
    "Opens a label on the one selected line for typing where it sits on the line (#67): with " +
      "add, a new label at the next free place along it (the middle, then the quarters); " +
      "otherwise its first label, or a new one when it has none. Enter or a click away keeps " +
      "the text as one board.connector.label; empty text removes the label.",
    LINE_LABEL_INPUT,
    [],
  ),
  view(
    "app.view.connector_preview_style",
    "Style the connector being drawn",
    "Sets the style of the line shown while a connector is dragged out (#515): color, width, " +
      "stroke (solid, dashed or dotted), the caps at both ends and opacity, each read on its " +
      "own, so a field that is malformed is drawn as the default. Opacity is never drawn below " +
      "25% so the line still shows where the drag is going. Give no style to draw it in the " +
      "default. The connector that is added when the drag ends keeps the style it is given " +
      "there; this changes only the line shown meanwhile, and is not saved with the board.",
    CONNECTOR_PREVIEW_STYLE_INPUT,
  ),
] as const satisfies readonly ViewCommand[];

/**
 * The name of one of the plugin's view commands or its read: a literal union.
 */
export type ConnectorViewName =
  | (typeof CONNECTOR_VIEW_TABLE)[number]["name"]
  | (typeof CONNECTOR_REQUEST_TABLE)[number]["name"];
