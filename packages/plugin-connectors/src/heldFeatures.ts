/**
 * @module
 * The connectors plugin's features held back for the alpha (ADR-0421, fiveStars 30), where a held
 * feature is a value inside a command that ships: a line's flow animation, which
 * `board.connector.style` writes as `patch.flow`, Delete and reconnect, which
 * `board.block.remove` runs with `reconnect`, and putting a block into the middle of a line,
 * which `board.connector.insert_block` does with `place` `along` or none (ADR-0459: its `end`,
 * the reference whiteboard's Add object at the end, ships), and the mind map's root mark
 * (ADR-0549), which a block added or a style patch may not set while mind maps are held, so nothing
 * starts a new map; a paste, a template or a copy of a stored map places blocks that exist and is
 * never refused. While a feature is held, an edit that writes the
 * value is refused by name, for the person's page and an agent alike; a line that already flows
 * keeps its flow, drawn, exported and kept byte for byte. Each check reads own fields only, so a
 * getter or a prototype name reads as nothing.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["An edit's input"] --> STYLE{"board.connector.style with patch.flow?"}
 *   STYLE -->|"yes, flowAnimation held"| REFUSED["Refused: feature.unreleased"]
 *   EDIT --> REMOVE{"board.block.remove with reconnect?"}
 *   REMOVE -->|"yes, deleteReconnect held"| REFUSED
 *   EDIT --> INSERT{"board.connector.insert_block with place along or none?"}
 *   INSERT -->|"yes, insertBlock held"| REFUSED
 *   EDIT --> ROOT{"board.block.add or a style patch that marks a map root?"}
 *   ROOT -->|"yes, mindMap held"| REFUSED
 * ```
 */
import type { PluginRefusal } from "@notorious/commands";

/**
 * The held feature of the flow picker: still, forward and backward on a line.
 */
export const FLOW_ANIMATION = "connectors.flowAnimation";

/**
 * The held feature of Delete and reconnect.
 */
export const DELETE_RECONNECT = "connectors.deleteReconnect";

/**
 * The held feature of putting a block into the middle of a line, splitting it.
 */
export const INSERT_BLOCK = "connectors.insertBlock";

/**
 * The held feature of mind maps (ADR-0549): a block marked as a map's root is refused while it is
 * held, so an agent cannot start a map by writing the mark itself.
 */
export const MIND_MAP = "connectors.mindMap";

/**
 * The own field `name` of `value`, or undefined: no getter runs and no prototype name is read.
 */
function ownField(value: unknown, name: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return Object.getOwnPropertyDescriptor(value, name)?.value;
}

/**
 * Whether an edit's input makes a new mind map root: a block it adds (`block`, or each of `blocks`,
 * read whole, stopping at the first mark) whose style marks it, or a style patch that sets the mark.
 * A fragment is never read: a paste, a cut and paste or a template places blocks that already exist,
 * so a stored map stays movable and copyable. Own fields only.
 */
function writesMapRoot(input: unknown): boolean {
  const marks = (block: unknown) => ownField(ownField(block, "style"), "mapRoot") === true;
  const blocks = ownField(input, "blocks");
  return marks(ownField(input, "block")) || (Array.isArray(blocks) && blocks.some(marks)) ||
    ownField(ownField(input, "patch"), "mapRoot") === true;
}

/**
 * The words of a refusal, naming what is held back.
 */
function heldWords(what: string): string {
  return `${what} is held back until a later release (feature.unreleased)`;
}

/**
 * Why an edit must not run while one of the connectors' held values is off: plain words, or null
 * when it writes none.
 */
export const CONNECTORS_REFUSAL: PluginRefusal = connectorsRefusal;

/**
 * The check behind `CONNECTORS_REFUSAL`, for the host the registry follows.
 */
function connectorsRefusal(
  host: Parameters<PluginRefusal>[0],
  name: string,
  input: unknown,
): string | null {
  if (!host.isFeatureOn(MIND_MAP) && writesMapRoot(input)) return heldWords("A mind map");
  if (name === "board.connector.style" && !host.isFeatureOn(FLOW_ANIMATION)) {
    const flow = ownField(ownField(input, "patch"), "flow");
    if (flow !== undefined) return heldWords("A line's flow animation");
  }
  if (name === "board.block.remove" && !host.isFeatureOn(DELETE_RECONNECT)) {
    if (ownField(input, "reconnect") === true) return heldWords("Delete and reconnect");
  }
  if (name === "board.connector.insert_block" && !host.isFeatureOn(INSERT_BLOCK)) {
    // Only the two places this build knows are held; a malformed one is the schema's to refuse.
    const place = ownField(input, "place");
    if (place === undefined || place === "along") {
      return heldWords("Putting a block into the middle of a line");
    }
  }
  return null;
}
