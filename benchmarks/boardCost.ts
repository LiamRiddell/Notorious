/**
 * @module
 * How far the core's count of a loaded board's memory is from the memory it takes (#1667,
 * ADR-0414): three boards of different shapes (200 notes, 2,000 notes, and 4,000 notes of long
 * repeated text, whose saved state is large for what it holds) are each opened in a process of
 * their own (`boardCostChild.ts`), as the board worker and the vault worker hold them, and what
 * `boardCost` says each takes is set against the memory the process grew by. The result is the
 * worst error of the three, in percent; `core.board-cost.error` holds it to 25.
 */
import { fromFileUrl } from "@std/path";
import { checkJson, number, object } from "@notorious/validation";
import { FormatError, IOError } from "@notorious/validation/errors";
import { Board } from "@notorious/model";
import type { BoardCostReport } from "./boardCostChild.ts";

/**
 * The copies of each board the child keeps open, after one that warms it up.
 */
const COPIES = 5;

/**
 * What a child prints.
 */
const REPORT = object({
  stateBytes: number({ min: 0, max: 2 ** 32, whole: true }),
  measuredBytes: number({ min: 0, max: 2 ** 40, whole: true }),
  countedBytes: number({ min: 0, max: 2 ** 40, whole: true }),
});

/**
 * The share, in percent, by which the counted memory differs from the measured: always the
 * size of the difference, never negative; NaN when nothing was measured.
 */
export function errorPercent(report: BoardCostReport): number {
  if (!(report.measuredBytes > 0)) return Number.NaN;
  const difference = Math.abs(report.countedBytes - report.measuredBytes);
  return Math.round(difference / report.measuredBytes * 1000) / 10;
}

/**
 * The worst error of `reports`, or NaN when there are none or one measured nothing.
 */
export function worstError(reports: readonly BoardCostReport[]): number {
  if (reports.length === 0) return Number.NaN;
  const errors = reports.map(errorPercent);
  return errors.some(Number.isNaN) ? Number.NaN : Math.max(...errors);
}

/**
 * A board of `count` notes whose text is `text(index)`, as its saved state.
 */
function savedBoard(count: number, text: (index: number) => string): Uint8Array {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    board.addBlock({
      id: `n${index}`,
      kind: "note",
      x: (index % 40) * 340,
      y: Math.floor(index / 40) * 200,
      w: 320,
      h: 180,
      text: text(index),
    });
  }
  board.document.commit();
  return board.document.exportSince(null);
}

/**
 * Opens `state` in a child and reads its report.
 */
async function reportOf(state: Uint8Array, folder: string, name: string): Promise<BoardCostReport> {
  const path = `${folder}/${name}.bin`;
  await Deno.writeFile(path, state);
  const output = await new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-read",
      "--v8-flags=--expose-gc",
      fromFileUrl(new URL("./boardCostChild.ts", import.meta.url)),
      path,
      String(COPIES),
    ],
    stdout: "piped",
    stderr: "piped",
  }).output();
  const printed = new TextDecoder().decode(output.stdout).trim();
  if (!output.success || printed === "") {
    throw new IOError({ message: `the board cost child for ${name} exited with ${output.code}` });
  }
  const read = checkJson(REPORT, printed.split("\n").at(-1) ?? "", "board cost report");
  if (!read.ok) throw new FormatError({ message: `${read.problem.path}: ${read.problem.message}` });
  return read.value;
}

/**
 * Measures the three boards and answers the worst error, in percent.
 */
export async function measureBoardCost(): Promise<number> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-board-cost-" });
  try {
    const states = [
      ["small", savedBoard(200, (index) => `note ${index} with some words in it`)],
      ["medium", savedBoard(2_000, (index) => `note ${index} with some words in it`)],
      ["repeated", savedBoard(4_000, () => "the same words repeated again and again ".repeat(40))],
    ] as const;
    const reports: BoardCostReport[] = [];
    // One child at a time, so no child's memory reading counts another's.
    for (const [name, state] of states) reports.push(await reportOf(state, folder, name));
    return worstError(reports);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}
