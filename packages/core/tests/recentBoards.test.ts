/**
 * The boards shown lately, kept per vault on this device (ADR-0279): what is kept and read back,
 * its bounds, a restart, a board deleted since, a vault forgotten, a full disk and quick writes.
 * Hostile: corrupt, foreign, oversized and over-long kept text, prototype words and look-alike
 * ids, a state file that refuses.
 */
import { assert, assertEquals } from "@std/assert";
import { ownField } from "@notorious/validation";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import {
  MAX_RECENT_BOARDS,
  MAX_RECENT_LENGTH,
  putFirst,
  readRecentBoards,
  RECENT_BOARDS_VERSION,
  recentBoardsSetting,
  writeRecentBoards,
} from "../src/recentBoards.ts";
import { runBoardCommand } from "./projectKit.ts";

const FIRST = "01JB8Q00000000000000000AAA";
const SECOND = "01JB8Q00000000000000000BBB";

/**
 * Kept text for these boards, at this version.
 */
function kept(boards: unknown, version: number = RECENT_BOARDS_VERSION): string {
  return JSON.stringify({ version, boards });
}

Deno.test("recent boards: what is written reads back, newest first", () => {
  assertEquals(readRecentBoards(writeRecentBoards([FIRST, SECOND])), [FIRST, SECOND]);
  assertEquals(readRecentBoards(writeRecentBoards([])), []);
});

Deno.test("recent boards: putting one first keeps it once and cuts to the bound", () => {
  assertEquals(putFirst([FIRST, SECOND], SECOND), [SECOND, FIRST]);
  assertEquals(putFirst([], FIRST), [FIRST]);
  let boards: string[] = [];
  for (let each = 0; each < 40; each++) {
    boards = putFirst(boards, `01JB8Q${String(each).padStart(20, "0")}`);
  }
  assertEquals(boards.length, MAX_RECENT_BOARDS);
  assertEquals(boards[0], `01JB8Q${"39".padStart(20, "0")}`);
});

Deno.test("recent boards: corrupt, foreign, other-version and oversized text reads as none", () => {
  const many = Array.from({ length: MAX_RECENT_BOARDS + 1 }, () => FIRST);
  const hostile: unknown[] = [
    undefined,
    null,
    7,
    {},
    [FIRST],
    "",
    "{not json",
    "null",
    "[]",
    kept([FIRST], 2),
    kept([FIRST, 7]),
    kept(["", "board", "x".repeat(27), "<script>", "01jb8q00000000000000000aaa"]),
    kept(PROTOTYPE_WORDS),
    kept(many),
    JSON.stringify({ version: 1, boards: [FIRST], extra: true }),
    JSON.stringify({ boards: [FIRST] }),
    " ".repeat(MAX_RECENT_LENGTH + 1),
  ];
  for (const text of hostile) assertEquals(readRecentBoards(text), [], String(text).slice(0, 40));
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("recent boards: a board named twice reads once, at its first place", () => {
  assertEquals(readRecentBoards(kept([FIRST, SECOND, FIRST])), [FIRST, SECOND]);
});

Deno.test("recent boards: the setting key is a valid setting key for any vault id", async () => {
  const state = new MemoryAppState();
  await state.setSetting(
    recentBoardsSetting("01JB8Q00000000000000000VVV"),
    writeRecentBoards([FIRST]),
  );
  assertEquals(
    readRecentBoards(await state.getSetting(recentBoardsSetting("01JB8Q00000000000000000VVV"))),
    [FIRST],
  );
});

/**
 * A core on `appState` with the vault in `root` open, closed after `run`.
 */
async function withCore(
  appState: MemoryAppState,
  root: string,
  run: (core: AppCore) => Promise<void>,
): Promise<void> {
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: root },
    () => newId(),
  );
  try {
    await run(core);
  } finally {
    await core.close();
  }
}

/**
 * A new board's document id.
 */
async function newBoard(core: AppCore, name: string): Promise<string> {
  await runBoardCommand(core, { name });
  const entry = (await core.snapshot()).entries.find((item) => item.name === name);
  return entry?.documentId ?? "";
}

/**
 * The boards the snapshot names as recent on the open vault.
 */
async function recentOf(core: AppCore): Promise<readonly string[] | undefined> {
  return (await core.snapshot()).vault?.recentBoards;
}

Deno.test("recent boards: shown boards are kept, read back after a restart and Home keeps them", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recent-" }));
  const appState = new MemoryAppState();
  try {
    let plan = "";
    let budget = "";
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      plan = await newBoard(core, "Plan");
      budget = await newBoard(core, "Budget");
      assertEquals(await recentOf(core), []);
      await core.runCommand("app.board.shown", { board: plan });
      const answer = await core.runCommand("app.board.shown", { board: budget });
      assertEquals(ownField(ownField(answer, "vault"), "recentBoards"), [budget, plan]);
      await core.runCommand("app.board.shown", { board: null });
      assertEquals(await recentOf(core), [budget, plan]);
      await core.runCommand("app.board.shown", { board: plan });
      assertEquals(await recentOf(core), [plan, budget]);
    });
    // A restart: a new core on the same app state names the same boards.
    await withCore(appState, root, async (core) => {
      await core.reopenLast();
      assertEquals(await recentOf(core), [plan, budget]);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("recent boards: a board the vault does not hold is not kept, one deleted since is not named", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recent-" }));
  const appState = new MemoryAppState();
  try {
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const plan = await newBoard(core, "Plan");
      const budget = await newBoard(core, "Budget");
      await core.runCommand("app.board.shown", { board: plan });
      await core.runCommand("app.board.shown", { board: "01JB8Q00000000000000000NNE" });
      await core.runCommand("app.board.shown", { board: budget });
      assertEquals(await recentOf(core), [budget, plan]);
      const entry = (await core.snapshot()).entries.find((item) => item.documentId === plan);
      await core.runCommand("vault.entry.remove", { entry: entry?.id ?? "" });
      assertEquals(await recentOf(core), [budget]);
      const vault = (await core.snapshot()).vault?.id ?? "";
      const held = readRecentBoards(await appState.getSetting(recentBoardsSetting(vault)));
      assertEquals(held, [budget, plan], "the kept list is only filtered when read");
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("recent boards: at most twelve are kept, and a corrupt setting starts a fresh list", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recent-" }));
  const appState = new MemoryAppState();
  try {
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const boards: string[] = [];
      for (let each = 0; each < 15; each++) boards.push(await newBoard(core, `Board ${each}`));
      for (const board of boards) await core.runCommand("app.board.shown", { board });
      const named = (await recentOf(core)) ?? [];
      assertEquals(named.length, MAX_RECENT_BOARDS);
      assertEquals(named[0], boards[14]);
      const vault = (await core.snapshot()).vault?.id ?? "";
      await appState.setSetting(recentBoardsSetting(vault), "{corrupt");
      assertEquals(await recentOf(core), []);
      await core.runCommand("app.board.shown", { board: boards[3] ?? "" });
      assertEquals(await recentOf(core), [boards[3] ?? ""]);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("recent boards: quick shown calls lose none of the boards", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recent-" }));
  const appState = new MemoryAppState();
  try {
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const boards = [await newBoard(core, "One"), await newBoard(core, "Two")];
      const third = await newBoard(core, "Three");
      // Three calls made without waiting for each other, as two windows or a fast hand would.
      await Promise.all(
        [...boards, third].map((board) => core.runCommand("app.board.shown", { board })),
      );
      const named = (await recentOf(core)) ?? [];
      assertEquals(new Set(named), new Set([...boards, third]));
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("recent boards: each vault has its own list, and forgetting a vault clears its list", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recent-" }));
  const appState = new MemoryAppState();
  try {
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const trip = (await core.snapshot()).vault?.id ?? "";
      const plan = await newBoard(core, "Plan");
      await core.runCommand("app.board.shown", { board: plan });
      assertEquals(await recentOf(core), [plan]);
      await core.runCommand("app.vault.create", { name: "Work", location: root });
      assertEquals(await recentOf(core), [], "another vault starts with none");
      await core.runCommand("app.vault.forget", { vault: trip });
      assertEquals(await appState.getSetting(recentBoardsSetting(trip)), null);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("recent boards: a state file that refuses to write never fails the page's call", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recent-" }));
  const appState = new MemoryAppState();
  try {
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const plan = await newBoard(core, "Plan");
      const vault = (await core.snapshot()).vault?.id ?? "";
      const key = recentBoardsSetting(vault);
      const write = appState.setSetting.bind(appState);
      // A full disk: the recent list's own write throws, every other write goes through.
      appState.setSetting = (name, value) =>
        name === key ? Promise.reject(new Error("disk full")) : write(name, value);
      const answer = await core.runCommand("app.board.shown", { board: plan });
      assertEquals(ownField(ownField(answer, "vault"), "board"), plan);
      assertEquals(await recentOf(core), []);
      appState.setSetting = write;
      await core.runCommand("app.board.shown", { board: plan });
      assert((await recentOf(core))?.[0] === plan, "the next call works");
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
