/**
 * @module
 * What one Tab or Enter costs in a mind map (#1832, ADR-0520): the best of nine plans of one key
 * on the same board, under `indexed` as the collaboration server plans, for maps of 50 to 10,000
 * nodes (a root, ten branches or a hundred, and leaves shared among them). The plans are read on
 * a board first laid out once, as Arrange leaves it, so a key moves only what it must. Each map is
 * read three ways: a sibling and a child of a node, and a child of the root; with the page's
 * `layOut: false` too past `MOST_TYPED_NODES`. It holds no budget: the laid out key is held to the
 * keystroke's 16 ms by the limit, which this reading is what sets, and run on develop's plugin
 * code it gives the figures a change is compared with.
 *
 * Run with `deno task benchmark:mind-map-key` from the tree to read, solo (`heavyRun`) for a figure
 * that counts.
 */
import "../apps/desktop/plugins/modelJoin.ts";
import { Board } from "@notorious/model";
import { createRegistry, MOST_TYPED_NODES } from "@notorious/commands";
import { applyOperations } from "@notorious/collaboration-server";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";
import { ArgumentError } from "@notorious/validation/errors";
import { printLine } from "../tools/terminal.ts";

const registry = createRegistry([CONNECTORS_COMMANDS]);
const WRITER = { kind: "person", name: "Benchmark" } as const;

/**
 * How many plans of a key are timed.
 */
const PLANS = 9;

/**
 * One key's best and median time over `PLANS` plans, and what it made.
 */
interface KeyReading {
  readonly bestMs: number;
  readonly medianMs: number;
  readonly operations: number;
  readonly laidOut: boolean;
}

/**
 * A map of `nodes` nodes: a root and `branches` first level nodes sharing the rest as leaves.
 */
export function mapOf(nodes: number, branches: number): Board {
  const on = Board.create();
  const root = { shape: "round_rectangle", mapRoot: true, mapLayout: "right_tree" } as const;
  on.addBlock({ id: "m", kind: "shape", x: 0, y: 0, w: 160, h: 56, text: "Topic", style: root });
  const style = { shape: "round_rectangle", fill: "none", border: "none" } as const;
  let count = 0;
  const grow = (parent: string): string => {
    const id = `n${++count}`;
    on.addBlock({ id, kind: "shape", x: 240, y: count * 72, w: 160, h: 56, text: id, style });
    on.addConnector(`l${count}`, parent, id, "", undefined, {
      fromAnchor: "right",
      toAnchor: "left",
    });
    return id;
  };
  const tops = Array.from({ length: branches }, () => grow("m"));
  for (let leaf = 0; count < nodes - 1; leaf++) grow(tops[leaf % branches] ?? "m");
  on.commit();
  return on;
}

/**
 * Lays the map out once as Arrange does, so the keys read after it move only what they must.
 */
function arrange(on: Board): void {
  const found = registry.get("board.mindmap.layout");
  if (found?.kind !== "edit") return;
  const operations = on.indexed(() =>
    found.plan(found.input.read({ id: "m" }, "input"), on, { board: null })
  );
  applyOperations(on, operations, "arrange", WRITER);
}

/**
 * Reads one key, `command` on block `id`, with the page's `layOut: false` when asked.
 */
export function readKey(on: Board, command: string, id: string, layOut?: false): KeyReading {
  const found = registry.get(command);
  if (found?.kind !== "edit") throw new ArgumentError({ message: `no edit command ${command}` });
  const input = found.input.read(layOut === undefined ? { id } : { id, layOut }, "input");
  const times: number[] = [];
  let operations: readonly { readonly action: string }[] = [];
  for (let plan = 0; plan < PLANS; plan++) {
    const started = performance.now();
    operations = on.indexed(() => found.plan(input, on, { board: null }));
    times.push(performance.now() - started);
  }
  times.sort((one, other) => one - other);
  return {
    bestMs: times[0] ?? 0,
    medianMs: times[Math.floor(PLANS / 2)] ?? 0,
    operations: operations.length,
    laidOut: operations.some((operation) => operation.action === "move"),
  };
}

/**
 * The sizes read: around the limit, a thousand and ten thousand.
 */
const SIZES: readonly (readonly [number, number])[] = [
  [50, 5],
  [MOST_TYPED_NODES, 10],
  [MOST_TYPED_NODES + 1, 10],
  [200, 10],
  [1_000, 10],
  [10_000, 100],
];

/**
 * The keys read: a sibling and a child of a node, and a child of the root.
 */
const KEYS: readonly (readonly [string, string])[] = [
  ["board.mindmap.sibling", "n5"],
  ["board.mindmap.child", "n5"],
  ["board.mindmap.child", "m"],
];

if (import.meta.main) {
  for (const [nodes, branches] of SIZES) {
    const on = mapOf(nodes, branches);
    if (nodes <= 1_000) arrange(on);
    for (const [command, id] of KEYS) {
      for (const layOut of nodes > MOST_TYPED_NODES ? [undefined, false as const] : [undefined]) {
        const reading = readKey(on, command, id, layOut);
        printLine(
          `${String(nodes).padStart(6)} nodes  ${command.padEnd(22)} ${id.padEnd(3)} ${
            layOut === false ? "layOut false" : "default     "
          }  best ${reading.bestMs.toFixed(1).padStart(6)} ms  median ${
            reading.medianMs.toFixed(1).padStart(6)
          } ms  ${reading.operations} operations${reading.laidOut ? ", laid out" : ""}`,
        );
      }
    }
  }
}
