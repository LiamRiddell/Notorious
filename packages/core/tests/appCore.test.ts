/**
 * The app's core end to end, with its real workers: a vault made in a temporary folder, a
 * board created and edited through the bridge, its changes pushed to the page as patches,
 * undone, saved by the vault worker, and read back after the vault is closed and opened again.
 */
import { STICKY_CORE } from "#sticky-core";
import { CONNECTORS_CORE } from "#connectors-core";
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { type AppCoreOptions } from "../src/appCoreOptions.ts";
import { canonicalFolder } from "../src/vaultLocations.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { assertFasterThan, present, removeWithRetry, renameWithRetry } from "#test-kit";
import {
  ask,
  askBoard,
  boardOf,
  command,
  cursorNow,
  follow,
  nextEvent,
  openVaultOf,
  patchOf,
  recordOf,
  refusalOf,
  resultsOf,
  send,
  snapshotOf,
  treeChangeOf,
} from "../testing.ts";

/**
 * A core on a fresh temporary folder, and a bridge to it, closed after `run`.
 */
async function withCore(
  run: (core: AppCore, bridge: PageBridge, root: string) => Promise<void>,
  composed: typeof STICKY_CORE & Pick<AppCoreOptions, "unreleasedPlugins"> = STICKY_CORE,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-core-" });
  const core = await AppCore.start(
    {
      ...composed,
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await run(core, bridge, root);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("app core: a board made, edited, undone and saved survives closing the vault", async () => {
  await withCore(async (core, bridge, root) => {
    const created = await ask(
      bridge,
      command("app.vault.create", {
        name: "My vault",
        location: join(root, "Documents"),
      }),
    );
    assertEquals(openVaultOf(created).name, "My vault");
    const tree = await askBoard(bridge, { name: "Trip" });
    const board = present(treeChangeOf(tree).board, "the new board");
    const snapshot = await ask(bridge, { type: "board.open", board });
    assertEquals(snapshot["blocks"], []);
    await follow(bridge, `board/${board}`);
    // An edit through the bridge comes back to the page as a patch with the block in it.
    const add = {
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 10, y: 20, w: 320, h: 120, text: "12 * 4" } },
    };
    const { cursor } = await bridge.next(-1);
    const done = await ask(bridge, { type: "board.run", board, commands: [add], note: null });
    assertEquals(done["ok"], true);
    const patch = patchOf(await nextEvent(bridge, cursor, "board.patch"));
    assertEquals(patch.blocks.map((block) => block.id), ["n1"]);
    // Undo removes it; redo brings it back. Each arrives as a patch.
    const before = await cursorNow(bridge);
    await ask(bridge, { type: "board.history", board, step: "undo" });
    const undone = patchOf(await nextEvent(bridge, before, "board.patch"));
    assertEquals(undone.removed, ["n1"]);
    // The person's own undo removed it, so an edit open on it would say "You removed".
    assertEquals(
      (undone.removedBy ?? []).map((remover) => [remover.block, remover.yours]),
      [["n1", true]],
    );
    assertEquals((await core.openBoard(board)).blocks.length, 0);
    const middle = await cursorNow(bridge);
    await ask(bridge, { type: "board.history", board, step: "redo" });
    await nextEvent(bridge, middle, "board.patch");
    assertEquals((await core.openBoard(board)).blocks.length, 1);
    // Typing sent as it happens, in one edit session, undoes as one change.
    for (const [at, text] of [[6, " ="], [8, " 48"]] as const) {
      const typed = { command: "board.text.insert", input: { id: "n1", at, text } };
      const sent = await cursorNow(bridge);
      const request = { type: "board.run", board, commands: [typed], note: null, group: "e-1" };
      assertEquals((await ask(bridge, request))["ok"], true);
      await nextEvent(bridge, sent, "board.patch");
    }
    assertEquals((await core.openBoard(board)).blocks[0]?.text, "12 * 4 = 48");
    const typedBefore = await cursorNow(bridge);
    await ask(bridge, { type: "board.history", board, step: "undo" });
    await nextEvent(bridge, typedBefore, "board.patch");
    assertEquals((await core.openBoard(board)).blocks[0]?.text, "12 * 4");
    // Close the vault (saving every board), open it again, and the block is still there.
    const path = openVaultOf(created).path;
    await ask(
      bridge,
      command("app.vault.create", { name: "Other", location: join(root, "Documents") }),
    );
    await ask(bridge, command("app.vault.open", { path }));
    const reopened = await ask(bridge, { type: "board.open", board });
    assertEquals(boardOf(reopened).blocks[0]?.text, "12 * 4");
  });
});

Deno.test("app core: the bridge refuses what the page should never send, by name", async () => {
  await withCore(async (_core, bridge, root) => {
    const board = "01JB8Q00000000000000000BRD";
    const move = [{ command: "board.block.move", input: {} }];
    const refusals: [unknown, string, string][] = [
      [{ type: "__proto__" }, "invalid_message", "message.method"],
      [{ type: "vault.delete" }, "unknown_method", "no method vault.delete"],
      [{ type: "app.state", extra: 1 }, "invalid_message", `unexpected field "extra"`],
      [{ type: "board.open", board: "../../etc" }, "invalid_message", "params.board"],
      [{ type: "board.open", board }, "refused", "no board"],
      [command("vault.board.create", { name: "x".repeat(201) }), "invalid_message", "at most 200"],
      [
        command("vault.board.create", { name: "Trip", parent: "../x" }),
        "invalid_message",
        "input.parent",
      ],
      [command("board.block.move", {}), "refused", "not a vault or app command"],
      [command("__proto__", {}), "invalid_message", "params.command"],
      [
        command("app.vault.create", { name: "a/b", location: join(root, "x") }),
        "refused",
        "a vault name",
      ],
      [
        { type: "board.run", board, commands: move, note: null, group: "__proto__" },
        "invalid_message",
        "params.group",
      ],
      [
        { type: "board.run", board, commands: move, note: null, group: "g".repeat(65) },
        "invalid_message",
        "params.group",
      ],
      [
        { type: "board.run", board, commands: [], note: null },
        "invalid_message",
        "params.commands",
      ],
    ];
    for (const [message, code, words] of refusals) {
      const reply = await send(bridge, message);
      assert(!reply.ok, JSON.stringify(message));
      assertEquals(reply.error.code, code, JSON.stringify(message));
      assert(refusalOf(reply).includes(words), `${refusalOf(reply)} (wanted ${words})`);
    }
    // A hostile field name never reaches the prototype.
    const hostile = JSON.parse(
      `{"type": "request", "id": 1, "method": "app.state", "params": {}, "__proto__": {"polluted": true}}`,
    );
    assertEquals((await bridge.receive(hostile)).ok, false);
    const hostileParams = JSON.parse(
      `{"type": "request", "id": 1, "method": "app.state", "params": {"__proto__": {"polluted": true}}}`,
    );
    assertEquals((await bridge.receive(hostileParams)).ok, false);
    assertEquals(recordOf({})["polluted"], undefined);
    assertEquals(Reflect.get(Object.prototype, "polluted"), undefined);
  });
});

Deno.test("app core: a page that fell behind is told to start over", async () => {
  await withCore(async (core, bridge, root) => {
    await core.createVault("Busy", join(root, "Documents"));
    await follow(bridge, `vault/${core.openVaultId}`);
    const created = await boardInProject(core, "Board");
    assert(created.board !== null);
    const { cursor } = await bridge.next(-1);
    assert(cursor >= 2, "the vault's snapshot and its new tree reached the page");
    const caughtUp = await bridge.next(0);
    assertEquals(caughtUp.restart, false);
    assertEquals(caughtUp.events[0]?.name, "vault.snapshot");
    assertEquals(caughtUp.events[0]?.seq, 1);
  });
});

Deno.test("app core: a closed bridge answers a waiting page at once, and every call after", async () => {
  await withCore(async (_core, bridge) => {
    const { cursor } = await bridge.next(-1);
    const started = performance.now();
    const waiting = bridge.next(cursor);
    bridge.close();
    const woken = await waiting;
    assertEquals(woken.events, []);
    await assertRejects(() => bridge.next(cursor), Error, "closing");
    assertFasterThan(
      performance.now() - started,
      1_000,
      "nothing waits for the long poll's time out",
    );
  });
});

Deno.test("app core: a vault's folder is fenced by its real path, existing or not", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-path-" });
  try {
    const real = await Deno.realPath(root);
    assertEquals(await canonicalFolder(root), real);
    assertEquals(await canonicalFolder(join(root, "New vault")), join(real, "New vault"));
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("app core: a note's lines are worked out by the Solve pool and pushed to the page", async () => {
  await withCore(async (core, bridge, root) => {
    await ask(
      bridge,
      command("app.vault.create", { name: "Solve", location: join(root, "Documents") }),
    );
    const tree = await askBoard(bridge, { name: "Trip" });
    const board = present(treeChangeOf(tree).board, "the new board");
    await follow(bridge, `board/${board}`);
    const add = {
      command: "board.block.add",
      input: {
        block: {
          id: "n1",
          kind: "note",
          x: 0,
          y: 0,
          w: 320,
          h: 120,
          text: "flights = 2 * 640 GBP\nflights * 2",
        },
      },
    };
    // The person's screen is over the note, so it waits as one on screen (ADR-0160).
    await core.presence(board, null, [], { x: 0, y: 0, w: 800, h: 600 });
    const { cursor } = await bridge.next(-1);
    await ask(bridge, { type: "board.run", board, commands: [add], note: null });
    const results = resultsOf(await nextEvent(bridge, cursor, "board.results"));
    assertEquals(results.block, "n1");
    assertEquals(results.lines.map((line) => line.text), ["£1,280.00", "£2,560.00"]);
    // The second line builds on the first, so adding them would count it twice: no Total.
    assertEquals(Object.hasOwn(results, "total"), false);
    // A reopened board brings the results it already has.
    const reopened = await ask(bridge, { type: "board.open", board });
    assertEquals(boardOf(reopened).results.length, 1);
  });
});

Deno.test("app core: a note's Total comes with its results, and a reopened board keeps it (ADR-0163)", async () => {
  await withCore(async (core, bridge, root) => {
    await ask(
      bridge,
      command("app.vault.create", { name: "Solve", location: join(root, "Documents") }),
    );
    const tree = await askBoard(bridge, { name: "Walks" });
    const board = present(treeChangeOf(tree).board, "the new board");
    await follow(bridge, `board/${board}`);
    const note = { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "2 km\n300 m" };
    await core.presence(board, null, [], { x: 0, y: 0, w: 800, h: 600 });
    const { cursor } = await bridge.next(-1);
    const commands = [{ command: "board.block.add", input: { block: note } }];
    await ask(bridge, { type: "board.run", board, commands, note: null });
    const results = resultsOf(await nextEvent(bridge, cursor, "board.results"));
    assertEquals(results.lines.map((line) => line.text), ["2.00 km", "300.00 m"]);
    assertEquals(results.total, "2.30 km");
    const reopened = await ask(bridge, { type: "board.open", board });
    assertEquals(boardOf(reopened).results[0]?.total, "2.30 km");
  });
});

/**
 * Makes a vault with a board holding note `n1` (a name, then `fl`) and frame `f1`, and waits for
 * the note's results; answers the board.
 */
async function solveBoard(bridge: PageBridge, root: string): Promise<string> {
  // A vault and a board in it, followed so its results reach the page.
  await ask(
    bridge,
    command("app.vault.create", { name: "Solve", location: join(root, "Documents") }),
  );
  const tree = await askBoard(bridge, { name: "Trip" });
  const board = present(treeChangeOf(tree).board, "the new board");
  await follow(bridge, `board/${board}`);
  // The note and the frame, added in one change; the note is worked out once it lands.
  const add = (block: Record<string, unknown>) => ({
    command: "board.block.add",
    input: { block },
  });
  const note = {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 120,
    text: "flights = 2 * 640 GBP\nfl",
  };
  const frame = { id: "f1", kind: "frame", x: 400, y: 0, w: 600, h: 400, title: "fl" };
  const { cursor } = await bridge.next(-1);
  const commands = [add(note), add(frame)];
  const written = await ask(bridge, { type: "board.run", board, commands, note: null });
  assertEquals(written["ok"], true);
  await nextEvent(bridge, cursor, "board.results");
  return board;
}

Deno.test("app core: a note's editor is offered the note's names and Solve's words (ADR-0161)", async () => {
  await withCore(async (_core, bridge, root) => {
    const board = await solveBoard(bridge, root);
    const suggest = (note: string, text: string) =>
      ask(bridge, { type: "solve.suggest", board, note, line: 1, text, at: text.length });
    const offered = await suggest("n1", "fl");
    const words = (value: Record<string, unknown>) =>
      Array.isArray(value["words"]) ? value["words"].map((word) => recordOf(word)["label"]) : [];
    assertEquals(words(offered).slice(0, 2), ["flights", "floor"]);
    assertEquals(offered["from"], 0);
    // A block Solve does not work out, and one the board does not hold, are offered nothing.
    assertEquals(await suggest("f1", "fl"), { from: 0, words: [] });
    assertEquals(await suggest("missing", "fl"), { from: 0, words: [] });
    // Hostile: a prototype word as a note, and a question over the limits, which is refused.
    assertEquals(await suggest("constructor", "fl"), { from: 0, words: [] });
    const long = await send(bridge, {
      type: "solve.suggest",
      board,
      note: "n1",
      line: 0,
      text: "x".repeat(2_001),
      at: 0,
    });
    assert(!long.ok);
    assertEquals(long.error.code, "invalid_message");
  });
});

Deno.test("app core: a note's editor colors its lines by Solve's own categories (ADR-0162)", async () => {
  await withCore(async (_core, bridge, root) => {
    const board = await solveBoard(bridge, root);
    const tokens = (note: string, lines: unknown) =>
      ask(bridge, { type: "solve.tokens", board, note, lines });
    const colored = await tokens("n1", [{ line: 2, text: "3 km to miles" }, {
      line: 1,
      text: "fl",
    }]);
    assertEquals(colored, {
      lines: [
        {
          line: 2,
          tokens: [
            { from: 0, to: 1, category: "number" },
            { from: 2, to: 4, category: "unit" },
            { from: 5, to: 7, category: "keyword" },
            { from: 8, to: 13, category: "unit" },
          ],
        },
        // `fl` alone is Solve's unit, the fluid ounce.
        { line: 1, tokens: [{ from: 0, to: 2, category: "unit" }] },
      ],
    });
    // A lone name the note defines is colored as a name.
    const named = await tokens("n1", [{ line: 1, text: "flights" }]);
    assertEquals(named, {
      lines: [{ line: 1, tokens: [{ from: 0, to: 7, category: "variable" }] }],
    });
    // A block Solve does not work out, one the board does not hold, and a prototype word get none.
    for (const note of ["f1", "missing", "constructor"]) {
      assertEquals(await tokens(note, [{ line: 0, text: "2 km" }]), { lines: [] }, note);
    }
    // Hostile: more lines than an editor shows, which is refused.
    const many = Array.from({ length: 201 }, (_, line) => ({ line, text: "2" }));
    const refused = await send(bridge, { type: "solve.tokens", board, note: "n1", lines: many });
    assert(!refused.ok);
    assertEquals(refused.error.code, "invalid_message");
  });
});

Deno.test("app core: a board exports to JSON Canvas and Markdown in a folder outside the vault", async () => {
  await withCore(async (core, bridge, root) => {
    const created = await ask(
      bridge,
      command("app.vault.create", { name: "Trips", location: join(root, "Documents") }),
    );
    const vault = openVaultOf(created).path;
    const tree = await askBoard(bridge, { name: "Planning" });
    const board = present(treeChangeOf(tree).board, "the new board");
    const add = {
      command: "board.block.add",
      input: {
        block: {
          id: "n1",
          kind: "note",
          x: 0,
          y: 0,
          w: 320,
          h: 120,
          title: "Budget",
          text: "12 * 4",
        },
      },
    };
    await follow(bridge, `board/${board}`);
    const { cursor } = await bridge.next(-1);
    await ask(bridge, { type: "board.run", board, commands: [add], note: null });
    // The export reads the person's view of the board, so wait until the change reached it.
    await nextEvent(bridge, cursor, "board.patch");
    const out = join(root, "Exports");
    await Deno.mkdir(out);
    const canvas = await ask(
      bridge,
      command("app.board.export", { board, format: "canvas", folder: out }),
    );
    assertEquals(canvas["written"], ["Planning.canvas"]);
    const parsed = JSON.parse(await Deno.readTextFile(join(out, "Planning.canvas")));
    assertEquals(parsed.nodes[0].id, "n1");
    const markdown = await ask(
      bridge,
      command("app.board.export", { board, format: "markdown", folder: out }),
    );
    assertEquals(markdown["written"], ["Budget.md"]);
    // A second export never replaces the first.
    const again = await ask(
      bridge,
      command("app.board.export", { board, format: "canvas", folder: out }),
    );
    assertEquals(again["written"], ["Planning (2).canvas"]);
    // Inside the vault, a missing folder, and a bad format are refused with reasons.
    const inside = await send(
      bridge,
      command("app.board.export", { board, format: "canvas", folder: vault }),
    );
    assert(!inside.ok && refusalOf(inside).includes("outside the vault"));
    const missing = await send(
      bridge,
      command("app.board.export", { board, format: "canvas", folder: join(root, "nowhere") }),
    );
    assert(!missing.ok && refusalOf(missing).includes("Can't find this folder"));
    // A selection writes only the blocks named (#2612); one the board lacks, even a prototype name,
    // is refused by its name before anything is written.
    const chosen = await ask(
      bridge,
      command("app.board.export", { board, format: "markdown", folder: out, blocks: ["n1"] }),
    );
    assertEquals(chosen["written"], ["Budget (2).md"]);
    for (const ghost of ["ghost", "__proto__"]) {
      const refused = await send(
        bridge,
        command("app.board.export", { board, format: "markdown", folder: out, blocks: [ghost] }),
      );
      assert(!refused.ok && refusalOf(refused).includes("block"), ghost);
    }
    const odd = await send(
      bridge,
      command("app.board.export", { board, format: "pdf", folder: out }),
    );
    assert(!odd.ok);
    await assertRejects(() => core.exportBoard("unknown", "canvas", out));
  });
});

Deno.test("app core: a board's card summary follows its changes and comes back with the app", async () => {
  await withCore(async (core, bridge, root) => {
    await ask(
      bridge,
      command("app.vault.create", { name: "Trips", location: join(root, "Documents") }),
    );
    const tree = await askBoard(bridge, { name: "Planning" });
    const board = present(treeChangeOf(tree).board, "the new board");
    await follow(bridge, `vault/${core.openVaultId}`);
    const { cursor } = await bridge.next(-1);
    const add = {
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "1 + 1" } },
    };
    await ask(bridge, { type: "board.run", board, commands: [add], note: null });
    const event = recordOf((await nextEvent(bridge, cursor, "vault.summary")).data);
    assertEquals(event["board"], board);
    const summary = recordOf(event["summary"]);
    assertEquals([summary["blocks"], summary["notes"]], [1, 1]);
    assert(summary["editedAt"] !== null, "a change records when it happened");
    const app = await ask(bridge, { type: "app.state" });
    assertEquals(snapshotOf(app).summaries[board]?.notes, 1);
  });
});

Deno.test("app core: a deleted project comes back with its boards, even after the vault reopens", async () => {
  await withCore(async (_core, bridge, root) => {
    const created = await ask(
      bridge,
      command("app.vault.create", { name: "Trips", location: join(root, "Documents") }),
    );
    const path = openVaultOf(created).path;
    const project = await ask(bridge, command("vault.project.create", { name: "Japan" }));
    const japan = present(treeChangeOf(project).created, "Japan");
    const tree = await ask(
      bridge,
      command("vault.board.create", { name: "Budget", parent: japan }),
    );
    const board = present(treeChangeOf(tree).board, "the new board");
    await follow(bridge, `board/${board}`);
    const { cursor } = await bridge.next(-1);
    const add = {
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "2 * 3" } },
    };
    await ask(bridge, { type: "board.run", board, commands: [add], note: null });
    await nextEvent(bridge, cursor, "board.patch");
    const removed = await ask(bridge, command("vault.entry.remove", { entry: japan }));
    assertEquals(removed["entries"], []);
    // Close the vault and open it again: the removal is still there to undo.
    await ask(
      bridge,
      command("app.vault.create", { name: "Other", location: join(root, "Documents") }),
    );
    const reopened = await ask(bridge, command("app.vault.open", { path }));
    const removals = snapshotOf(reopened).removed;
    assertEquals(removals.map((item) => [item.name, item.boards]), [["Japan", 1]]);
    assertEquals(treeChangeOf(removed).removal, removals[0]?.id, "the delete names its removal");
    const restored = await ask(
      bridge,
      command("vault.entry.restore", { removal: removals[0]?.id }),
    );
    const entries = treeChangeOf(restored).entries;
    assertEquals(entries.map((entry) => [entry.kind, entry.name]), [["project", "Japan"], [
      "board",
      "Budget",
    ]]);
    assertEquals(entries[1]?.documentId, board, "the board points at its own document again");
    const snapshot = await ask(bridge, { type: "board.open", board });
    assertEquals(boardOf(snapshot).blocks[0]?.text, "2 * 3");
    // Once restored it is gone from the list, and restoring it again is refused.
    assertEquals((await ask(bridge, { type: "app.state" }))["removed"], []);
    const again = await send(bridge, command("vault.entry.restore", { removal: removals[0]?.id }));
    assert(!again.ok && refusalOf(again).includes("no longer"));
  });
});

Deno.test("app core: a delete names its own removal, so a later delete by another writer is not undone (#1194)", async () => {
  await withCore(async (_core, bridge, root) => {
    await ask(
      bridge,
      command("app.vault.create", { name: "Trips", location: join(root, "Documents") }),
    );
    const first = present(
      treeChangeOf(await ask(bridge, command("vault.project.create", { name: "A" }))).created,
      "A",
    );
    const second = present(
      treeChangeOf(await ask(bridge, command("vault.project.create", { name: "B" }))).created,
      "B",
    );
    const removedFirst = treeChangeOf(
      await ask(bridge, command("vault.entry.remove", { entry: first })),
    );
    // Another writer deletes B meanwhile, so B is now the newest removal.
    const removedSecond = treeChangeOf(
      await ask(bridge, command("vault.entry.remove", { entry: second })),
    );
    const listed = snapshotOf(await ask(bridge, { type: "app.state" })).removed;
    assertEquals(listed.map((item) => item.name), ["B", "A"]);
    assertEquals(listed.map((item) => item.id), [removedSecond.removal, removedFirst.removal]);
    const restored = await ask(
      bridge,
      command("vault.entry.restore", { removal: removedFirst.removal }),
    );
    const back = treeChangeOf(restored).entries;
    assertEquals(back.map((entry) => entry.name), ["A"]);
    assertEquals(treeChangeOf(restored).removal, undefined, "a restore names no removal");
    const left = snapshotOf(await ask(bridge, { type: "app.state" })).removed;
    assertEquals(left.map((item) => item.name), ["B"]);
    // Other tree edits leave the removal out.
    const entry = present(back[0]?.id, "A again");
    const renamed = await ask(bridge, command("vault.entry.rename", { entry, name: "C" }));
    assertEquals(treeChangeOf(renamed).removal, undefined);
  });
});

Deno.test("app core: the app tells the page where agents connect, once it is serving them", async () => {
  await withCore(async (core, bridge) => {
    assertEquals((await ask(bridge, { type: "app.state" }))["agentEndpoint"], null);
    core.setAgentEndpoint("http://127.0.0.1:47321/mcp");
    assertEquals(
      (await ask(bridge, { type: "app.state" }))["agentEndpoint"],
      "http://127.0.0.1:47321/mcp",
    );
  });
});

Deno.test("app core: the app says when the agent address is not on its usual port, and only while it is serving one (ADR-0684)", async () => {
  await withCore(async (core, bridge) => {
    assertEquals((await ask(bridge, { type: "app.state" }))["agentEndpointMoved"], false);
    core.setAgentEndpoint("http://127.0.0.1:47330/mcp", true);
    assertEquals((await ask(bridge, { type: "app.state" }))["agentEndpointMoved"], true);
    core.setAgentEndpoint("http://127.0.0.1:47321/mcp");
    assertEquals((await ask(bridge, { type: "app.state" }))["agentEndpointMoved"], false);
    // No address cannot be a moved one, whatever it was told.
    core.setAgentEndpoint(null, true);
    const none = await ask(bridge, { type: "app.state" });
    assertEquals([none["agentEndpoint"], none["agentEndpointMoved"]], [null, false]);
  });
});

Deno.test("app core: each write tells the page the person's undo depth, kept for a reopen", async () => {
  await withCore(async (core, bridge, root) => {
    await ask(bridge, command("app.vault.create", { name: "V", location: join(root, "Docs") }));
    const board = String(
      (await askBoard(bridge, { name: "Trip" }))["board"],
    );
    const opened = await ask(bridge, { type: "board.open", board });
    assertEquals(opened["history"], { undo: 0, redo: 0 }, "a fresh board undoes nothing");
    const add = {
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 } },
    };
    const done = await ask(bridge, { type: "board.run", board, commands: [add], note: null });
    // The depth names what Undo would take, the run's first command (#1738, protocol 58).
    assertEquals(done["history"], { undo: 1, redo: 0, undoLabel: "Add a block" });
    const undone = await ask(bridge, { type: "board.history", board, step: "undo" });
    assertEquals(undone["history"], { undo: 0, redo: 1, redoLabel: "Add a block" });
    assertEquals(undone["label"], "Add a block", "the undo names what it undid");
    // Nothing more to undo: refused, with the depth, so the button stays dimmed.
    const refused = await ask(bridge, { type: "board.history", board, step: "undo" });
    assertEquals([refused["ok"], refused["history"]], [false, {
      undo: 0,
      redo: 1,
      redoLabel: "Add a block",
    }]);
    // A board opened again in the page starts from the depth the last answer left.
    assertEquals((await core.openBoard(board)).history, {
      undo: 0,
      redo: 1,
      redoLabel: "Add a block",
    });
  });
});

Deno.test("app core: an undo and a redo tell the page the blocks they changed (#196)", async () => {
  await withCore(async (_core, bridge, root) => {
    // A vault with a board open, holding two notes.
    await ask(bridge, command("app.vault.create", { name: "V", location: join(root, "Docs") }));
    const board = String(
      (await askBoard(bridge, { name: "Trip" }))["board"],
    );
    await ask(bridge, { type: "board.open", board });
    const add = (id: string, y: number) => ({
      command: "board.block.add",
      input: { block: { id, kind: "note", x: 0, y, w: 320, h: 120 } },
    });
    await ask(bridge, { type: "board.run", board, commands: [add("n1", 0)], note: null });
    await ask(bridge, { type: "board.run", board, commands: [add("n2", 200)], note: null });
    // Both moved in one run, then that run undone and redone.
    const move = (id: string) => ({ command: "board.block.move", input: { id, x: 50, y: 50 } });
    const moved = await ask(bridge, {
      type: "board.run",
      board,
      commands: [move("n1"), move("n2")],
      note: null,
    });
    assertEquals(moved["touched"], undefined, "a write that is not a step names nothing");
    const undone = await ask(bridge, { type: "board.history", board, step: "undo" });
    assertEquals(sortedIds(undone["touched"]), ["n1", "n2"]);
    assertEquals(undone["kept"], undefined);
    const redone = await ask(bridge, { type: "board.history", board, step: "redo" });
    assertEquals(sortedIds(redone["touched"]), ["n1", "n2"]);
  });
});

Deno.test("app core: single-key shortcuts are on until turned off, and only on or off is taken", async () => {
  await withCore(async (_core, bridge) => {
    const name = "singleKeys";
    const shown = async () =>
      recordOf((await ask(bridge, { type: "app.state" }))["preferences"])[name];
    assertEquals(await shown(), "on");
    await ask(bridge, command("app.preference.set", { name, value: "off" }));
    assertEquals(await shown(), "off");
    await ask(bridge, command("app.preference.set", { name, value: "on" }));
    assertEquals(await shown(), "on");
    const hostile = [
      { name: "__proto__", value: "off" },
      { name: "singlekeys", value: "off" },
      { name, value: false },
      { name, value: "maybe" },
      { name, value: "off", extra: 1 },
      { name },
    ];
    for (const input of hostile) {
      const reply = await send(bridge, command("app.preference.set", input));
      assertEquals(reply.ok, false, JSON.stringify(input));
    }
    assertEquals(await shown(), "on");
  });
});

Deno.test("app core: a recent vault that moved, needs a newer app or is damaged shows why, and a newer one that reads opens read-only", async () => {
  await withCore(async (core, bridge, root) => {
    const make = async (name: string) =>
      openVaultOf(
        await ask(bridge, command("app.vault.create", { name, location: join(root, "Documents") })),
      );
    const moved = await make("Moved");
    const newer = await make("Newer");
    const readable = await make("Readable");
    const damaged = await make("Damaged");
    await make("Current");
    await renameWithRetry(moved.path, join(root, "Documents", "Elsewhere"));
    await Deno.writeTextFile(
      join(newer.path, "notorious.json"),
      JSON.stringify({ format: 999, id: newer.id, createdAt: new Date().toISOString() }),
    );
    // A newer manifest that still reads opens read-only (ADR-0408), so its row keeps no status.
    const readableFile = join(readable.path, "notorious.json");
    const kept: unknown = JSON.parse(await Deno.readTextFile(readableFile));
    await Deno.writeTextFile(readableFile, JSON.stringify({ ...Object(kept), format: 999 }));
    assert((await send(bridge, command("app.vault.open", { path: readable.path }))).ok);
    await Deno.writeTextFile(join(damaged.path, "notorious.json"), "{ not json");
    for (const vault of [moved, newer, damaged]) {
      const refused = await send(bridge, command("app.vault.open", { path: vault.path }));
      assert(!refused.ok);
    }
    const app = await ask(bridge, { type: "app.state" });
    const statuses = Object.fromEntries(
      snapshotOf(app).recent.map((vault) => [vault.name, vault.status]),
    );
    assertEquals(statuses, {
      Moved: "missing",
      Newer: "newer",
      Readable: null,
      Damaged: "damaged",
      Current: null,
    });
    // Located again at its new place, the moved vault opens and its status clears.
    await ask(bridge, command("app.vault.open", { path: join(root, "Documents", "Elsewhere") }));
    const after = await core.snapshot();
    assertEquals(after.recent.find((vault) => vault.id === moved.id)?.status, null);
    // Removing a vault from the list forgets it and leaves its folder alone.
    await ask(bridge, command("app.vault.forget", { vault: damaged.id }));
    assert(!(await core.snapshot()).recent.some((vault) => vault.id === damaged.id));
    assert((await Deno.stat(damaged.path)).isDirectory);
    const odd = await send(bridge, command("app.vault.forget", { vault: "../x" }));
    assert(!odd.ok);
  });
});

Deno.test("page bridge: hostile: an envelope that is not a plain request is refused by name", async () => {
  await withCore(async (_core, bridge) => {
    class Request {
      type = "request";
      id = 1;
      method = "app.state";
      params = {};
    }
    const request = { type: "request", id: 1, method: "app.state", params: {} };
    const tooWide = Object.fromEntries(
      Array.from({ length: 65 }, (_, index) => [`field${index}`, index]),
    );
    const trap = new Proxy({}, {
      ownKeys() {
        throw new Error("trap");
      },
    });
    const notAMessage = "a message is a request, a subscribe or an unsubscribe";
    const refusals: [unknown, string][] = [
      [null, notAMessage],
      [["app.state"], notAMessage],
      [{}, notAMessage],
      [{ type: 7 }, notAMessage],
      [{ type: "app.state" }, notAMessage],
      [{ type: "toString" }, notAMessage],
      [trap, notAMessage],
      [new Request(), "message"],
      [{ ...tooWide, ...request }, "message"],
      [{ ...request, id: -1 }, "message.id"],
      [{ ...request, id: 2 ** 53 }, "message.id"],
      [{ ...request, method: "toString" }, "message.method"],
      [{ ...request, method: "constructor" }, "message.method"],
      [{ ...request, method: "<script>alert(1)</script>" }, "message.method"],
      [{ ...request, method: "app.state\u202e" }, "message.method"],
      [{ ...request, method: "a".repeat(100_000) }, "message.method"],
    ];
    for (const [message, words] of refusals) {
      const reply = await bridge.receive(message);
      assert(!reply.ok, String(words));
      assert(refusalOf(reply).includes(words), `${refusalOf(reply)} (wanted ${words})`);
      assertEquals(
        reply.error.code === "invalid_message" || reply.error.code === "unknown_method",
        true,
      );
    }
    // The request still runs once the envelope is right.
    assert((await bridge.receive(request)).ok);
  });
});

/**
 * A list of ids in a reply, sorted, or an empty list for anything else.
 */
function sortedIds(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).sort() : [];
}

Deno.test("app core: joining a released block is its own undo step, undone without moving it (#508)", async () => {
  await withCore(async (core, bridge, root) => {
    await ask(bridge, command("app.vault.create", { name: "V", location: join(root, "Docs") }));
    const board = String((await askBoard(bridge, { name: "Trip" }))["board"]);
    await ask(bridge, { type: "board.open", board });
    const add = (id: string, x: number) => ({
      command: "board.block.add",
      input: { block: { id, kind: "sticky", x, y: 0, w: 100, h: 100 } },
    });
    const both = [add("a", 0), add("b", 600)];
    await ask(bridge, { type: "board.run", board, commands: both, note: null });
    // The drag's move commits first, then the release joins the moved block to the block near it.
    const move = { command: "board.block.move", input: { id: "b", x: 130, y: 0 } };
    await ask(bridge, { type: "board.run", board, commands: [move], note: null });
    const near = { command: "board.block.connect_near", input: { ids: ["b"] } };
    const joined = await ask(bridge, { type: "board.run", board, commands: [near], note: null });
    // The step is named for the person's Undo, as every step is.
    const step = { undo: 3, redo: 0, undoLabel: "Connect blocks brought close together" };
    assertEquals(joined["history"], step, "the join is a step of its own");
    assertEquals(await connectorsOn(core, board, 1), 1);
    // Already joined: no change, no undo step.
    const again = await ask(bridge, { type: "board.run", board, commands: [near], note: null });
    assertEquals(again["history"], step, "already joined is not a step");
    // Undo takes the connector away and leaves the block where it was dropped.
    await ask(bridge, { type: "board.history", board, step: "undo" });
    assertEquals(await connectorsOn(core, board, 0), 0);
    assertEquals((await core.openBoard(board)).blocks.find((block) => block.id === "b")?.x, 130);
    // Connect near is held back for the alpha (ADR-0421, until 0.39.0): a development run's
    // developer switch opens it, as it opens a held plugin.
  }, { ...CONNECTORS_CORE, unreleasedPlugins: true });
});

/**
 * How many connectors the board shows once it has `want`, waiting briefly for the view to catch up.
 */
async function connectorsOn(core: AppCore, board: string, want: number): Promise<number> {
  let count = (await core.openBoard(board)).connectors.length;
  for (let tries = 0; count !== want && tries < 100; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    count = (await core.openBoard(board)).connectors.length;
  }
  return count;
}
