/**
 * @module
 * Replay through the Core API end to end (#339): a page opens a replay of a board, follows its
 * `replay/<session>` topic, scrubs and compares, while people keep editing the live board. A
 * board never loaded, or removed meanwhile, still replays from its history; a replay closes
 * with its vault; and a hostile page cannot reach a replay that is not open, a board of no open
 * vault, or Object.prototype.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import {
  REPLAY_COMPARISON,
  REPLAY_FRAME,
  REPLAY_SESSION,
  REPLAY_TIMELINE,
} from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, cursorNow, follow, nextEvent, refusalOf, send } from "../testing.ts";

/**
 * What each test gets: the core, a page bridge to it, the open vault and its first board.
 */
interface Opened {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly root: string;
  readonly vault: string;
  readonly board: string;
}

/**
 * A core with a vault open holding one board, and a page bridge to it.
 */
async function withBoard(run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-replay-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    const vault = (await core.createVault("Replay", join(root, "Documents"))).vault?.id;
    const board = (await boardInProject(core, "Plan")).board;
    assert(vault !== undefined && board !== null);
    await run({ core, bridge, root, vault, board });
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Adds `count` notes to `board`, one change each, as a person would.
 */
async function addNotes(core: AppCore, board: string, count: number, from = 0): Promise<void> {
  for (let index = from; index < from + count; index++) {
    const block = { id: `n${index}`, kind: "note", x: index * 10, y: 0, w: 320, h: 120, text: "1" };
    // No note, as a person's quick edits have none: each is still a step of its own (#342).
    const add = [{ command: "board.block.add", input: { block } }];
    const result = await core.run(board, add, null);
    assert(result.ok);
  }
}

/**
 * Opens a replay of `board` through the bridge, read through the reply's schema.
 */
async function openReplay(bridge: PageBridge, board: string) {
  return REPLAY_SESSION.read(await ask(bridge, { type: "replay.open", board }), "replay");
}

/**
 * Asks the bridge for a method that answers nothing.
 */
async function call(bridge: PageBridge, message: Record<string, unknown>): Promise<void> {
  const answer = await ask(bridge, message);
  assertEquals(answer["value"] ?? null, null);
}

Deno.test("replay through the core: a page opens, follows, scrubs, compares and closes", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await addNotes(core, board, 5);
    const replay = await openReplay(bridge, board);
    assertEquals(replay.board, board);
    assert(replay.changes >= 5, `${replay.changes} changes`);
    const topic = `replay/${replay.session}`;
    const cursor = await cursorNow(bridge);
    await follow(bridge, topic);
    const snapshot = await nextEvent(bridge, cursor, "replay.snapshot");
    assertEquals([snapshot.topic, REPLAY_SESSION.read(snapshot.data, "data")], [topic, replay]);
    // The last change shows every note; the frame arrives on the replay's topic.
    const before = await cursorNow(bridge);
    await call(bridge, {
      type: "replay.seek",
      session: replay.session,
      at: { index: replay.changes - 1 },
    });
    const frame = REPLAY_FRAME.read((await nextEvent(bridge, before, "replay.frame")).data, "f");
    assertEquals([frame.full, frame.blocks.length], [true, 5]);
    const page = REPLAY_TIMELINE.read(
      await ask(bridge, {
        type: "replay.timeline",
        session: replay.session,
        from: 0,
        limit: 1_000,
        author: { kind: "person", name: null },
      }),
      "timeline",
    );
    assertEquals(page.total, replay.changes);
    // Five quick edits with no note are five steps of the person's (#342).
    assertEquals(page.entries.length, 5);
    assert(page.entries.every((entry) => entry.author?.kind === "person"));
    const compared = REPLAY_COMPARISON.read(
      await ask(bridge, {
        type: "replay.compare",
        session: replay.session,
        from: { index: -1 },
        to: { time: Number.MAX_SAFE_INTEGER },
      }),
      "comparison",
    );
    assertEquals(compared.added, ["n0", "n1", "n2", "n3", "n4"]);
    const closing = await cursorNow(bridge);
    await call(bridge, { type: "replay.close", session: replay.session });
    const closed = await nextEvent(bridge, closing, "replay.closed");
    assertEquals(closed.data, { session: replay.session, reason: "asked" });
    const after = await send(bridge, {
      type: "replay.seek",
      session: replay.session,
      at: { index: 0 },
    });
    assert(!after.ok);
    assertEquals([after.error.code, refusalOf(after)], ["refused", "that replay is not open"]);
  });
});

Deno.test("replay through the core: live editing goes on while a replay is open, and the copy stays as it was", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await addNotes(core, board, 3);
    const first = await openReplay(bridge, board);
    // People keep editing; the replay holds the history as it was when it opened.
    await addNotes(core, board, 3, 3);
    const second = await openReplay(bridge, board);
    assertEquals(second.changes, first.changes + 3);
    const compare = async (session: string) =>
      REPLAY_COMPARISON.read(
        await ask(bridge, {
          type: "replay.compare",
          session,
          from: { index: -1 },
          to: { index: Number.MAX_SAFE_INTEGER },
        }),
        "comparison",
      ).added.length;
    assertEquals([await compare(first.session), await compare(second.session)], [3, 6]);
  });
});

Deno.test("replay through the core: a board never loaded, or removed meanwhile, still replays", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await addNotes(core, board, 2);
    // A second board made and never opened: the vault reads its history from its files.
    const quiet = await boardInProject(core, "Quiet");
    assert(quiet.board !== null && quiet.created !== null);
    const unloaded = await openReplay(bridge, quiet.board);
    assertEquals(unloaded.board, quiet.board);
    // The first board is removed while its replay is open; the replay works on its copy.
    const replay = await openReplay(bridge, board);
    const id = (await core.snapshot()).entries.find((item) => item.documentId === board)?.id;
    assert(id !== undefined);
    await core.remove(id);
    const cursor = await cursorNow(bridge);
    await follow(bridge, `replay/${replay.session}`);
    await call(bridge, { type: "replay.seek", session: replay.session, at: { index: 99 } });
    const frame = REPLAY_FRAME.read((await nextEvent(bridge, cursor, "replay.frame")).data, "f");
    assertEquals([frame.clamped, frame.blocks.length], [true, 2]);
    // A removed board cannot be opened as a new replay.
    const refused = await send(bridge, { type: "replay.open", board });
    assert(!refused.ok);
    assertEquals(refusalOf(refused), "no open vault holds that board");
  });
});

Deno.test("replay through the core: a page that joins late asks for the whole board", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await addNotes(core, board, 4);
    const replay = await openReplay(bridge, board);
    await call(bridge, { type: "replay.seek", session: replay.session, at: { index: 1 } });
    // Another window follows now and missed the first frame: it asks for a whole one.
    const late = new PageBridge(core);
    try {
      const cursor = await cursorNow(late);
      await follow(late, `replay/${replay.session}`);
      await call(late, {
        type: "replay.seek",
        session: replay.session,
        at: { index: replay.changes - 1 },
        full: true,
      });
      const frame = REPLAY_FRAME.read((await nextEvent(late, cursor, "replay.frame")).data, "f");
      assertEquals([frame.full, frame.seq, frame.blocks.length], [true, 2, 4]);
    } finally {
      late.close();
    }
  });
});

Deno.test("replay through the core: closing the vault closes its replays and tells their topics", async () => {
  await withBoard(async ({ core, bridge, board, root }) => {
    await addNotes(core, board, 1);
    const replay = await openReplay(bridge, board);
    const cursor = await cursorNow(bridge);
    await follow(bridge, `replay/${replay.session}`);
    // Making another vault lets this one go.
    await core.createVault("Next", join(root, "Documents"));
    const closed = await nextEvent(bridge, cursor, "replay.closed");
    assertEquals(closed.data, { session: replay.session, reason: "vault_closed" });
    const again = await bridge.receive({
      type: "subscribe",
      id: 92,
      topic: `replay/${replay.session}`,
      after: null,
    });
    assert(!again.ok);
    assertEquals(refusalOf(again), "that replay is not open");
  });
});

Deno.test("replay through the core: a replay asked for as its vault closes is never left open (#838)", async () => {
  await withBoard(async ({ core, bridge, board, root }) => {
    await addNotes(core, board, 3);
    // Replays asked for one after another while another vault is made, which lets this one go.
    let done = false;
    const making = core.createVault("Next", join(root, "Documents")).finally(() => (done = true));
    const codes: string[] = [];
    while (!done) {
      // A turn of the event loop between asks, so the vault's closing moves on.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const reply = await send(bridge, { type: "replay.open", board });
      if (!reply.ok) {
        codes.push(reply.error.code);
        continue;
      }
      const opened = REPLAY_SESSION.read(reply.value, "replay");
      // One answered after the vault closed was closed with it; one before is closed here.
      if (done) assertEquals(core.replaySnapshot(opened.session), null, "closed with its vault");
      else await call(bridge, { type: "replay.close", session: opened.session });
    }
    await making;
    // Refused as closed while it was opening, or by name once no open vault held the board.
    assert(codes.every((code) => code === "closed" || code === "refused"), codes.join());
  });
});

Deno.test("replay through the core: security: hostile sessions, boards and topics are refused by name", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await addNotes(core, board, 1);
    const replay = await openReplay(bridge, board);
    await expectPrototypeUntouched(async () => {
      let id = 100;
      for (const word of PROTOTYPE_WORDS) {
        for (const method of ["replay.seek", "replay.timeline", "replay.compare", "replay.close"]) {
          const params = {
            session: word,
            at: { index: 0 },
            from: method === "replay.timeline" ? 0 : { index: 0 },
            to: { index: 0 },
            limit: 1,
            author: null,
          };
          const fields: Record<string, readonly string[]> = {
            "replay.seek": ["session", "at"],
            "replay.timeline": ["session", "from", "limit", "author"],
            "replay.compare": ["session", "from", "to"],
            "replay.close": ["session"],
          };
          const picked = Object.fromEntries(
            Object.entries(params).filter(([key]) => fields[method]?.includes(key)),
          );
          const reply = await send(bridge, { type: method, ...picked });
          // Closing a replay that is not open does nothing; the rest are refused.
          if (method === "replay.close" && reply.ok) continue;
          assert(!reply.ok, `${method} ${word}`);
        }
        const topic = await bridge.receive({
          type: "subscribe",
          id: id++,
          topic: `replay/${word}`,
          after: null,
        });
        assert(!topic.ok, `replay/${word}`);
        const open = await send(bridge, { type: "replay.open", board: word });
        assertEquals(open.ok, false);
      }
    });
    // A board id in its form that no open vault holds, and one with a markup-shaped id.
    for (
      const [other, expected] of [
        ["01JB8Q00000000000000000ZZZ", "refused"],
        ["<script>alert(1)</script>", "invalid_message"],
      ] as const
    ) {
      const reply = await send(bridge, { type: "replay.open", board: other });
      assert(!reply.ok);
      assertEquals(reply.error.code, expected, refusalOf(reply));
    }
    assert(core.replaySnapshot(replay.session) !== null, "the real replay is untouched");
  });
});
