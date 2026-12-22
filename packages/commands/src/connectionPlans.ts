/**
 * @module
 * Holding a connection to rules and limits before it is drawn (#538, ADR-0136; limits #500,
 * ADR-0246): `board.connector.add` and
 * `board.connector.reconnect` take `refuse`, the rules a caller wants the connection held to, and
 * refuse the whole change as `invalid` naming the first rule it breaks; `board.connector.check`
 * answers every rule a connection would break without drawing it. The rules themselves
 * (`brokenRules`) live with the flow graph in the model's entry without the CRDT, so the page and
 * the collaboration server read them alike.
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import type { Board } from "@notorious/model";
import {
  type BrokenRule,
  brokenRules,
  CONNECTION_RULES,
  type ConnectionLimits,
  type ConnectionRule,
  FlowGraph,
} from "@notorious/model/blocks";
import type { BlocksMessage, ConnectorTarget } from "@notorious/protocol";
import { CommandError, type RequestAnswer } from "./registry.ts";
import { list, number, object, oneOf, optional } from "./schema.ts";

/**
 * The `refuse` and `rules` fields: some of `CONNECTION_RULES`, each once.
 */
export const CONNECTION_RULE_LIST = list(
  oneOf(
    CONNECTION_RULES,
    "self: from a block to itself; repeat: the blocks are joined that way already; loop: a " +
      "flow already runs back from the second block to the first",
  ),
  { max: CONNECTION_RULES.length, unique: true },
);

/**
 * The most connectors a limit may allow a block: the board holds no more than 10,000.
 */
export const MAX_CONNECTION_LIMIT = 10_000;

/**
 * The `limits` field (#500, ADR-0246): the most connectors a block may have leaving it
 * (`outgoing`) and arriving at it (`incoming`), whole numbers from 0 to 10,000; a side left out
 * has no limit.
 */
export const CONNECTION_LIMITS_FIELD = object({
  outgoing: optional(number({
    min: 0,
    max: MAX_CONNECTION_LIMIT,
    whole: true,
    description: "The most connectors that may leave the first block, counting this one",
  })),
  incoming: optional(number({
    min: 0,
    max: MAX_CONNECTION_LIMIT,
    whole: true,
    description: "The most connectors that may arrive at the second block, counting this one",
  })),
});

/**
 * The board's connectors as a flow graph, leaving out connector `without` when given.
 */
function boardGraph(board: Board, without?: string): FlowGraph {
  const connectors = [...board.connectors().values()];
  return new FlowGraph(
    without === undefined ? connectors : connectors.filter((each) => each.id !== without),
  );
}

/**
 * Whether `limits` names any limit.
 */
function hasLimits(limits: ConnectionLimits): boolean {
  return limits.outgoing !== undefined || limits.incoming !== undefined;
}

/**
 * Throws `invalid` naming the first rule among `rules` that a connector from `from` to `to`
 * breaks on `graph`; does nothing when it keeps them all.
 */
function refuseBroken(
  graph: FlowGraph,
  from: ConnectorTarget,
  to: ConnectorTarget,
  rules: readonly ConnectionRule[],
  limits: ConnectionLimits,
): void {
  const [first] = brokenRules(graph, from, to, rules, limits);
  if (first !== undefined) {
    throw new CommandError("invalid", `refused by ${first.rule}: ${first.message}`);
  }
}

/**
 * Refuses a new connector from `from` to `to` on `board` that breaks one of `rules` or passes
 * one of `limits`.
 */
export function checkNewConnection(
  board: Board,
  from: ConnectorTarget,
  to: ConnectorTarget,
  rules: readonly ConnectionRule[] | undefined,
  limits: ConnectionLimits = {},
): void {
  if ((rules === undefined || rules.length === 0) && !hasLimits(limits)) return;
  refuseBroken(boardGraph(board), from, to, rules ?? [], limits);
}

/**
 * Refuses moving `end` of connector `id` on `board` to `target` when the connector it makes
 * breaks one of `rules`, read without the connector itself. A connector that is not there is
 * left for the board to refuse as missing.
 */
export function checkMovedEnd(
  board: Board,
  move: { readonly id: string; readonly end: "from" | "to"; readonly target: ConnectorTarget },
  rules: readonly ConnectionRule[] | undefined,
  limits: ConnectionLimits = {},
): void {
  // Only the end that moves can pass its limit: the other end stays where it was.
  const moved: ConnectionLimits = move.end === "from"
    ? { outgoing: limits.outgoing }
    : { incoming: limits.incoming };
  if ((rules === undefined || rules.length === 0) && !hasLimits(moved)) return;
  const connector = board.connector(move.id);
  if (connector === undefined) return;
  const from = move.end === "from" ? move.target : connector.from;
  const to = move.end === "to" ? move.target : connector.to;
  refuseBroken(boardGraph(board, move.id), from, to, rules ?? [], moved);
}

/**
 * What `board.connector.check` answers for `input`, from a read of the whole board: whether the
 * connection keeps every rule asked (all of them unless named), and each rule it breaks. A block
 * end the board does not hold is refused as missing.
 */
export function connectionAnswer(
  input: {
    readonly from: ConnectorTarget;
    readonly to: ConnectorTarget;
    readonly rules?: readonly ConnectionRule[];
    readonly limits?: ConnectionLimits;
  },
  reply: BlocksMessage,
): RequestAnswer {
  const blocks = new Set(reply.blocks.map((block) => block.id));
  for (const end of [input.from, input.to]) {
    if (typeof end === "string" && !blocks.has(end)) {
      return { ok: false, code: "missing", message: `no block ${end}` };
    }
  }
  const broken: BrokenRule[] = brokenRules(
    new FlowGraph(reply.connectors),
    input.from,
    input.to,
    input.rules ?? CONNECTION_RULES,
    input.limits ?? {},
  );
  return {
    ok: true,
    value: { from: input.from, to: input.to, allowed: broken.length === 0, broken },
  };
}
