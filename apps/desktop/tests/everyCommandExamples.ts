/**
 * @module
 * The examples of `everyCommandUndoes.test.ts` that need the board made ready first (#1738): a
 * command whose input names something the schema cannot make (a fragment copied from the board, a
 * second picture, a resolved thread, two stickies lying on each other) is given a function that
 * sets the seeded board up and answers the input. The setup runs before the board is read as text,
 * so only the command's own change is taken back. The module also names the commands that are not
 * one undo step on purpose, each with its reason.
 */
import "../plugins/modelJoin.ts";
import { assert } from "@std/assert";
import type { Board } from "@notorious/model";
import { type BoardFragment, fragmentOf } from "@notorious/model/fragment";
import { boardFragmentSource } from "@notorious/commands";
import type { CommandCall } from "@notorious/protocol";
import { PICTURE, type Seeded } from "./everyKindBoard.ts";

/**
 * An example that readies the seeded board and answers the command's input.
 */
export type PreparedExample = (seed: Seeded) => unknown;

/**
 * Another picture in the vault, by its hash, as an image block names it.
 */
const OTHER_PICTURE = Object.freeze({ asset: `${"cd".repeat(32)}.png`, width: 80, height: 60 });

/**
 * A file asset a table row holds.
 */
const FILE_A = `${"ab".repeat(32)}.png`;

/**
 * A second file asset a table row holds.
 */
const FILE_B = `${"cd".repeat(32)}.png`;

/**
 * Runs `calls` one at a time on the seeded board, so a later one finds what an earlier one made. A
 * call the board refuses leaves it as it was: the command is then tried from there.
 */
function ready(seed: Seeded, calls: readonly CommandCall[]): void {
  for (const call of calls) seed.run([call]);
}

/**
 * A call that adds a block.
 */
function addBlock(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * The copy of a block as Ctrl+C writes it.
 */
function copyOf(board: Board, id: string): BoardFragment {
  const made = fragmentOf(boardFragmentSource(board), [id], null);
  assert(made.ok, made.ok ? "" : made.message);
  return made.fragment;
}

/**
 * Two stickies lying on each other, far from the seeded blocks; answers their ids.
 */
function overlapping(seed: Seeded): readonly string[] {
  ready(seed, [
    addBlock({ id: "o1", kind: "sticky", x: 700, y: 12_000, w: 200, h: 200 }),
    addBlock({ id: "o2", kind: "sticky", x: 750, y: 12_050, w: 200, h: 200 }),
  ]);
  return ["o1", "o2"];
}

/**
 * A thread `t7` on the board, resolved: what Reopen takes back.
 */
function resolvedThread(seed: Seeded): string {
  ready(seed, [
    {
      command: "board.comment.add",
      input: { anchor: { type: "board", x: 10, y: 10 }, text: "hello", id: "t7" },
    },
    { command: "board.comment.resolve", input: { thread: "t7" } },
  ]);
  return "t7";
}

/**
 * A frame `fr` on the board holding a sticky `in` that sits out past its edge, and a second frame
 * `fr2` above it whose order the board has been given; answers nothing.
 */
function framesToArrange(seed: Seeded): void {
  ready(seed, [
    addBlock({ id: "fr", kind: "frame", x: 0, y: -2000, w: 600, h: 400, title: "F" }),
    addBlock({ id: "fr2", kind: "frame", x: 0, y: -3000, w: 600, h: 400, title: "G" }),
    addBlock({ id: "in", kind: "sticky", x: 50, y: -1900, w: 200, h: 100, parent: "fr" }),
    {
      command: "board.frame.reorder",
      input: { ids: ["fr"], frame: "fr2", place: "before" },
    },
  ]);
}

/**
 * A table `tb` whose first row holds two files.
 */
function tableWithFiles(seed: Seeded): void {
  // The table first, then its first row's files, each call on its own so the second finds the table.
  ready(seed, [
    {
      command: "board.table.add",
      input: {
        id: "tb",
        x: 5000,
        y: 0,
        title: "T",
        columns: [{ name: "Name" }, { name: "Qty", type: "number" }],
        rows: [["a", "1"], ["b", "2"]],
      },
    },
    {
      command: "board.table.row.files",
      input: {
        id: "tb",
        row: "r1",
        files: [
          { asset: FILE_A, name: "a.png", bytes: 10 },
          { asset: FILE_B, name: "b.png", bytes: 10 },
        ],
      },
    },
  ]);
}

/**
 * The input of a command that needs no setup beyond the seeded board.
 */
function plain(input: unknown): PreparedExample {
  return () => input;
}

/**
 * The prepared examples, by command name.
 */
export const PREPARED: Readonly<Record<string, PreparedExample>> = Object.freeze({
  "board.block.connect_near": plain({ ids: ["x1", "x2"], distance: 150 }),
  "board.block.expand": (seed) => {
    ready(seed, [{ command: "board.block.collapse", input: { ids: ["k"] } }]);
    return { ids: ["k"] };
  },
  "board.block.separate": (seed) => ({ ids: overlapping(seed) }),
  "board.block.style": plain({ ids: ["k"], patch: { fill: "red" } }),
  "board.style.paste": plain({ ids: ["k"], style: { fill: "red" } }),
  "board.blocks.paste": (seed) => ({
    fragment: copyOf(seed.board, seed.id),
    at: { x: 900, y: 900 },
  }),
  "board.clipboard.paste": plain({ text: "hello world", at: { x: 900, y: 900 } }),
  "board.comment.reopen": (seed) => ({ thread: resolvedThread(seed) }),
  "board.connector.float": (seed) => {
    ready(seed, [{
      command: "board.connector.reconnect",
      input: { id: "c", end: "to", block: "s", anchor: "top" },
    }]);
    return { ids: ["c"], end: "to" };
  },
  "board.connector.reconnect": plain({ id: "c", end: "to", block: "x1", anchor: "top" }),
  "board.frame.fit": (seed) => {
    framesToArrange(seed);
    return { ids: ["fr"] };
  },
  "board.frame.organize": (seed) => {
    framesToArrange(seed);
    return {};
  },
  "board.frame.show": (seed) => {
    framesToArrange(seed);
    ready(seed, [{ command: "board.frame.hide", input: { ids: ["fr"] } }]);
    return { ids: ["fr"] };
  },
  "board.image.add": plain({ id: "im2", image: PICTURE, x: 900, y: 25_000 }),
  "board.image.crop": plain({ id: "k", rect: { x: 0, y: 0, w: 0.5, h: 0.5 } }),
  "board.image.match_size": (seed) => {
    ready(seed, [{
      command: "board.image.add",
      input: { id: "im2", image: OTHER_PICTURE, x: 900, y: 25_000 },
    }]);
    return { ids: ["k", "im2"], dimension: "width" };
  },
  "board.image.replace": plain({ id: "k", image: OTHER_PICTURE }),
  "board.image.size": plain({ ids: ["k"], size: "half" }),
  "board.link.convert": (seed) => {
    ready(seed, [addBlock({
      id: "yt",
      kind: "linkCard",
      x: 0,
      y: 30_000,
      w: 300,
      h: 120,
      href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    })]);
    return { ids: ["yt"], view: "embed" };
  },
  "board.link.retarget": (seed) => ({ block: seed.id, target: "01JB8Q00000000000000000ABC" }),
  "board.stroke.recognize": plain({
    points: [0, 0, 0.5, 100, 0, 0.5, 100, 100, 0.5, 0, 100, 0.5, 0, 0, 0.5],
  }),
  "board.table.row.attach": (seed) => {
    tableWithFiles(seed);
    return { id: "tb", row: "r2", files: [{ asset: FILE_A, name: "a.png", bytes: 10 }] };
  },
  "board.table.row.cover": (seed) => {
    tableWithFiles(seed);
    return { id: "tb", row: "r1", asset: FILE_A };
  },
  "board.table.row.file.move": (seed) => {
    tableWithFiles(seed);
    return { id: "tb", row: "r1", asset: FILE_A, to: 1 };
  },
  "board.table.row.file.remove": (seed) => {
    tableWithFiles(seed);
    return { id: "tb", row: "r1", asset: FILE_A };
  },
  "board.table.row.files": (seed) => {
    tableWithFiles(seed);
    return { id: "tb", row: "r2", files: [{ asset: FILE_B, name: "b.png", bytes: 10 }] };
  },
  "board.text.check": (seed) => {
    ready(seed, [{
      command: "board.text.list",
      input: { id: "k", from: 0, to: 1, list: "check" },
    }]);
    return { id: "k", line: 0 };
  },
  "board.text.delete": plain({ id: "k", at: 0, length: 1 }),
  "board.text.format": plain({ id: "k", from: 0, to: 1, mark: "bold", value: true }),
  "board.text.list": plain({ id: "k", from: 0, to: 1, list: "bullet" }),
  "board.text.replace": plain({ find: "words", replace: "other" }),
});

/**
 * Commands that are not one undo step of their own on purpose, each with why. The test holds each
 * one to the same rule as `NEEDS_AN_EXAMPLE`: if a run of it ever is undone whole, it comes off
 * this list.
 */
export const ACCOUNTED_FOR: Readonly<Record<string, string>> = Object.freeze({
  "board.block.point":
    "a block's pointer is written only through the server's pointer check, which the board actor " +
    "alone does not run; its point, add and undo are held in collaboration-server pointerGate.test.ts",
  "board.comment.edit": "editing a message is a person's own act, not undone (ADR-0192)",
  "board.comment.reply": "posting a message is not undone, a person edits or removes it (ADR-0192)",
  "board.comment.mark_all_read": "a person's own read state, not part of the board and not undone",
  "board.comment.mark_read": "a person's own read state, not part of the board and not undone",
  "board.comment.mark_unread": "a person's own read state, not part of the board and not undone",
});
