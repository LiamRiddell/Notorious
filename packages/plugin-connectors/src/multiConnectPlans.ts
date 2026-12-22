/**
 * @module
 * Many blocks joined to one at once (#525, ADR-0200 addendum): `board.connector.add_many` draws a
 * connector from each block named in `from` to the block `to`, as one change and one undo step,
 * as React Flow's multi connection line example draws from several selected nodes.
 *
 * - Each pair is held to the rules `refuse` names exactly as `board.connector.add` holds one
 *   (`self`, `repeat`, `loop`). Every new connector runs into the same block, so none can change
 *   what the others are checked against: each pair is read against the board as it stands.
 * - Rules broken by `refuse` refuse the whole change as `invalid`, naming up to
 *   `MAX_NAMED_REFUSALS` pairs and the rule each breaks. With `skip_refused` the pairs that break
 *   a rule are left out instead and the rest are drawn, the way a removal's joins leave a pair
 *   already joined (ADR-0135). Nothing is drawn for a selection that breaks every rule.
 * - A block that is not on the board is refused as `missing` before anything changes, and more
 *   than `MAX_MULTI_CONNECTIONS` blocks are refused as `too_large` before anything is read.
 * - The blocks are named by the caller, never looked up by a word it typed, so a name such as
 *   `constructor` is an ordinary id that is either on the board or missing.
 *
 * ```mermaid
 * flowchart LR
 *   A["Idea"] --> T["Plan"]
 *   B["Draft"] --> T
 *   C["Review"] --> T
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import {
  type BrokenRule,
  brokenRules,
  type ConnectionRule,
  type FlowEdge,
  FlowGraph,
} from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import type { BoardOperation, ConnectorAnchor, LineShape } from "@notorious/protocol";
import { CommandError, newLineShape, type PlanBoard as Board } from "@notorious/commands";

/**
 * The most blocks one `board.connector.add_many` joins to the block they all run to.
 */
export const MAX_MULTI_CONNECTIONS = 1_000;

/**
 * The most refused pairs a refusal names, so a message stays short; the count of the rest is said.
 */
export const MAX_NAMED_REFUSALS = 5;

/**
 * What `board.connector.add_many` reads, after its schema.
 */
export interface MultiConnectInput {
  readonly from: readonly string[];
  readonly to: string;
  readonly fromAnchor?: ConnectorAnchor;
  readonly toAnchor?: ConnectorAnchor;
  readonly style?: Record<string, unknown>;
  readonly refuse?: readonly ConnectionRule[];
  readonly skip_refused?: boolean;
}

/**
 * A board as joining many blocks reads it.
 */
export interface MultiConnectSource {
  /**
   * Whether block `id` is on the board.
   */
  hasBlock(id: string): boolean;
  /**
   * Whether a connector `id` is on the board, so a new one takes another id.
   */
  hasConnector(id: string): boolean;
  /**
   * The connectors on the board, as the flow graph reads them.
   */
  connectors(): Iterable<FlowEdge>;
  /**
   * The shape a new line takes on this board (ADR-0504).
   */
  newLineShape(): LineShape;
}

/**
 * `board` as joining many blocks reads it.
 */
export function boardMultiConnectSource(board: Board): MultiConnectSource {
  return {
    hasBlock: (id) => board.hasBlock(id),
    hasConnector: (id) => board.hasConnector(id),
    connectors: () => board.connectors().values(),
    newLineShape: () => newLineShape(board),
  };
}

/**
 * A pair and the first rule it breaks.
 */
interface RefusedPair {
  readonly from: string;
  readonly broken: BrokenRule;
}

/**
 * Refuses a list longer than `MAX_MULTI_CONNECTIONS` and any block the board does not hold.
 */
function checkBlocks(board: MultiConnectSource, input: MultiConnectInput): void {
  if (input.from.length > MAX_MULTI_CONNECTIONS) {
    throw new CommandError(
      "too_large",
      `${input.from.length} blocks to join, more than ${MAX_MULTI_CONNECTIONS}`,
    );
  }
  for (const id of [input.to, ...input.from]) {
    if (!board.hasBlock(id)) throw new CommandError("missing", `no block ${id}`);
  }
}

/**
 * The pairs among `from` that break a rule in `rules` when joined to `to`, in order, each with
 * the first rule it breaks.
 */
function refusedPairs(
  board: MultiConnectSource,
  input: MultiConnectInput,
  rules: readonly ConnectionRule[],
): RefusedPair[] {
  if (rules.length === 0) return [];
  const graph = new FlowGraph(board.connectors());
  const refused: RefusedPair[] = [];
  for (const from of input.from) {
    const [broken] = brokenRules(graph, from, input.to, rules);
    if (broken !== undefined) refused.push({ from, broken });
  }
  return refused;
}

/**
 * Throws `invalid` naming the first `MAX_NAMED_REFUSALS` refused pairs and how many more there are.
 */
function refuseWhole(refused: readonly RefusedPair[], to: string): never {
  const named = refused.slice(0, MAX_NAMED_REFUSALS).map((pair) =>
    `${pair.from} to ${to}: refused by ${pair.broken.rule}: ${pair.broken.message}`
  );
  const more = refused.length - named.length;
  throw new CommandError(
    "invalid",
    named.join("; ") + (more > 0 ? `; and ${more} more pairs` : ""),
  );
}

/**
 * The connectors that join each block of `input.from` to `input.to`, each drawn in the board's
 * line shape as `board.connector.add` draws one. Refuses as described in the module; an empty plan when
 * `skip_refused` leaves every pair out.
 */
export function planConnectMany(
  board: MultiConnectSource,
  input: MultiConnectInput,
): BoardOperation[] {
  checkBlocks(board, input);
  const refused = refusedPairs(board, input, input.refuse ?? []);
  if (refused.length > 0 && input.skip_refused !== true) refuseWhole(refused, input.to);
  const skipped = new Set(refused.map((pair) => pair.from));
  const made = new Set<string>();
  const taken = (candidate: string) => made.has(candidate) || board.hasConnector(candidate);
  const operations: BoardOperation[] = [];
  for (const from of input.from) {
    if (skipped.has(from)) continue;
    const id = newCopyId("c", taken);
    made.add(id);
    operations.push({
      action: "connect",
      id,
      from,
      to: input.to,
      ...(input.fromAnchor === undefined ? {} : { fromAnchor: input.fromAnchor }),
      ...(input.toAnchor === undefined ? {} : { toAnchor: input.toAnchor }),
      style: { shape: board.newLineShape(), ...input.style },
    });
  }
  return operations;
}
