/**
 * @module
 * The failures the vault expects are passed over by name, and every other one reaches the log
 * (#1288, ADR-0326): a disk that refuses a save is the board's save problem and writes no log
 * line, while a crash journal that cannot be read still lets the board open and says why.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import { ArgumentError, UnexpectedError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { BoardJournal, newId, VaultFenceError, VaultService } from "../module.ts";
import { FILE_SYSTEM_ERRORS, isFileSystemError } from "../src/fileFailures.ts";
import { newBoard } from "./projectKit.ts";

/**
 * Runs `run` with every logged line kept, and answers them.
 */
async function logged(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  // Lines an earlier test logged while no route took them are let go first.
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    await run();
  } finally {
    restore();
  }
  return lines;
}

/**
 * A change to `board` as the board worker sends it: a note added at `x`.
 */
async function noteAt(vault: VaultService, board: string, x: number): Promise<Uint8Array> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id: `note${x}`, kind: "note", x, y: 0, w: 200, h: 100 });
  edited.commit();
  return document.exportSince(before);
}

Deno.test("expected failures: the disk's errors and the fence's are file system errors", () => {
  assert(isFileSystemError(new Deno.errors.NotFound("gone")));
  assert(isFileSystemError(new Deno.errors.PermissionDenied("refused")));
  assert(isFileSystemError(new Deno.errors.AlreadyExists("taken")));
  assert(isFileSystemError(new VaultFenceError("outside_vault", "outside")));
  assert(FILE_SYSTEM_ERRORS.includes(VaultFenceError));
  assert(FILE_SYSTEM_ERRORS.includes(Deno.errors.NotFound));
});

Deno.test("expected failures: a fault, a refusal or a look-alike is no file system error", () => {
  const values: readonly unknown[] = [
    new TypeError("a fault"),
    new UnexpectedError({ message: "a fault" }),
    new ArgumentError({ message: "a refusal" }),
    { name: "NotFound", message: "looks like one" },
    Object.create(null),
    "NotFound",
    null,
    undefined,
    { __proto__: null, constructor: Deno.errors.NotFound },
  ];
  values.forEach((value, at) => assert(!isFileSystemError(value), `value ${at}`));
});

Deno.test("expected failures: a save the disk refuses is the board's problem and logs nothing", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-expected-" }));
  const folder = join(root, "vault");
  const vault = await VaultService.start(folder, newId(), true);
  try {
    const board = present((await newBoard(vault, "Budget")).board);
    await vault.loadBoard(board);
    // A file in the way of the board's next chunk makes the disk refuse the save.
    const changes = join(folder, "docs", board, "changes");
    const [replica] = [...Deno.readDirSync(changes)].map((entry) => entry.name);
    assert(replica !== undefined);
    const chunks = [...Deno.readDirSync(join(changes, replica))].length;
    const next = join(changes, replica, `${String(chunks + 1).padStart(6, "0")}.chg`);
    await Deno.writeTextFile(next, "in the way");
    vault.append(board, await noteAt(vault, board, 40));
    const lines = await logged(async () => {
      assert((await vault.retrySaves()).saveProblem === null, "nothing failed yet");
      await vault.flush(board).catch((error) => assert(isFileSystemError(error)));
      assert((await vault.retrySaves()).saveProblem !== null);
    });
    assertEquals(lines, []);
    await Deno.remove(next);
    assertEquals((await vault.retrySaves()).saveProblem, null);
  } finally {
    await vault.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("expected failures: a crash journal that cannot be read still opens the board, and says why", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-expected-" }));
  const folder = join(root, "vault");
  const journalFolder = join(root, "journal");
  try {
    const first = await VaultService.start(folder, newId(), true, journalFolder);
    const board = present((await newBoard(first, "Budget")).board);
    await first.close();
    // A folder where the board's journal file goes cannot be read as one.
    await Deno.mkdir(new BoardJournal(journalFolder).pathOf(board), { recursive: true });
    const second = await VaultService.start(folder, newId(), false, journalFolder);
    try {
      const lines = await logged(async () => {
        const document = CrdtDocument.create();
        document.import(await second.loadBoard(board));
      });
      assertEquals(lines.length, 1, lines.join("\n"));
      assert(lines[0]?.includes('"vault-worker"'), lines[0]);
    } finally {
      await second.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
