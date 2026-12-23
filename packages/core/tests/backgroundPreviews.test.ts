/**
 * @module
 * Previews of boards nobody opens, end to end through the real core (#160, ADR-0280): a stand-in
 * page opens the hidden render window's bridge, follows its board and answers the preview
 * requests as the real page does. A board the person never opened gets a picture kept with its
 * stamp; an edit makes it paint again; an empty board gets none; nothing is painted on battery
 * saver or for another window; a host that will not open a window ends in a stop, not a loop; the
 * command that hints a board is the window's own and is not offered to agents.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64 } from "@std/encoding";
import { eventually, EVENTUALLY_LIMIT_MS, removeWithRetry } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import { IMAGE_REQUEST } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import { PageBridge } from "../src/pageBridge.ts";
import type { RenderOpenOutcome, RenderPort } from "../src/renderPort.ts";
import { cursorNow, follow, nextEvent, snapshotOf } from "../testing.ts";

function pngOf(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(49);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(bytes.buffer).setUint32(8, 13);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

const PREVIEW_PICTURE = {
  data: encodeBase64(pngOf(64, 32)),
  width: 64,
  height: 32,
  scale: 0.1,
  scaledDown: false,
  area: { x: -16, y: -16, w: 640, h: 320 },
};

/**
 * A host whose hidden windows run a stand-in page that answers preview requests.
 */
class PreviewHost implements RenderPort {
  available = true;
  mode: "answer" | "fail" = "answer";
  readonly opened: string[] = [];
  readonly requests: Array<{ preview: number | undefined; theme: string | undefined }> = [];
  readonly bridges = new Map<string, PageBridge>();
  core: AppCore | null = null;

  open(window: string): Promise<RenderOpenOutcome> {
    if (this.mode === "fail") return Promise.resolve({ kind: "refused", reason: "open_failed" });
    const core = this.core;
    if (core === null) return Promise.resolve({ kind: "refused", reason: "unavailable" });
    this.opened.push(window);
    const bridge = new PageBridge(core, { window });
    this.bridges.set(window, bridge);
    void this.#page(bridge);
    return Promise.resolve({ kind: "opened" });
  }

  close(window: string): Promise<void> {
    this.bridges.get(window)?.close();
    this.bridges.delete(window);
    return Promise.resolve();
  }

  async #page(bridge: PageBridge): Promise<void> {
    try {
      const state = await bridge.call("app.state");
      if (!state.ok) return;
      const board = snapshotOf(state.value).vault?.board;
      if (typeof board !== "string") return;
      let cursor = await cursorNow(bridge);
      await follow(bridge, `board/${board}`);
      while (true) {
        const { events, cursor: next } = await bridge.next(cursor);
        cursor = next;
        for (const event of events) {
          if (event.name !== "board.image.request") continue;
          const request = IMAGE_REQUEST.read(event.data, "request");
          this.requests.push({ preview: request.preview, theme: request.theme });
          await bridge.call("board.image.answer", {
            request: request.request,
            image: PREVIEW_PICTURE,
            refusal: null,
          });
        }
      }
    } catch {
      // The bridge closed: the window is gone.
    }
  }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Waits until `check` answers something other than null, however long the machine takes, and
 * fails only past the test kit's limit for a hang (#1223).
 */
async function until<Value>(check: () => Promise<Value | null>): Promise<Value> {
  return await eventually(check, "the painter's work", EVENTUALLY_LIMIT_MS, 40);
}

async function withCore(
  run: (core: AppCore, host: PreviewHost, events: AppEvent[]) => Promise<void>,
  host: PreviewHost = new PreviewHost(),
  render = true,
  idleMs = 120,
  rescanMs = 150,
): Promise<void> {
  // A core with short timing, a vault the stand-in host paints for, and its events kept.
  const root = await Deno.makeTempDir({ prefix: "notorious-bgpreview-" });
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      ...(render ? { renders: host } : {}),
      previewTiming: {
        idleMs,
        startDelayMs: 40,
        busyRetryMs: 60,
        powerRetryMs: 300,
        gapMs: 20,
        checkGapMs: 1,
        rescanMs,
        maxFailures: 3,
      },
    },
    () => newId(),
  );
  host.core = core;
  const events: AppEvent[] = [];
  core.listen((event) => events.push(event));
  try {
    await core.createVault("Previews", join(root, "Documents"));
    await run(core, host, events);
  } finally {
    await core.close();
    await removeWithRetry(root).catch(() => {});
  }
}

/**
 * Puts a note on a board and waits until the board holds it.
 */
async function addNote(core: AppCore, board: string, text: string): Promise<void> {
  const wrote = await core.run(
    board,
    [{
      command: "board.block.add",
      input: { block: { id: newId(), kind: "note", x: 0, y: 0, w: 320, h: 120, text } },
    }],
    null,
    null,
  );
  assert(wrote.ok, JSON.stringify(wrote));
  for (let tries = 0; tries < 100; tries++) {
    if ((await core.openBoard(board)).blocks.length > 0) return;
    await wait(40);
  }
}

Deno.test("background previews: a board nobody opened gets a picture, kept and announced", async () => {
  await withCore(async (core, host, events) => {
    const made = await boardInProject(core, "Never opened");
    assert(made.board !== null);
    const board = made.board;
    await addNote(core, made.board, "hello");
    const got = await until(async () => (await core.readBoardPreview(board, "light")).preview);
    assert(got !== null, "a preview was painted");
    assertEquals([got.width, got.height, got.seq], [64, 32, 0]);
    assertEquals(got.area, PREVIEW_PICTURE.area);
    assertEquals(host.requests[0]?.preview, 0, "asked as a preview, at full size first");
    assert(host.opened.length >= 1);
    assert(
      events.some((event) => event.type === "vault.preview" && event.board === made.board),
      "the window is told",
    );
  });
});

Deno.test("background previews: the first window opening a board keeps them waiting, the render window does not (#1469)", async () => {
  await withCore(
    async (core, host) => {
      const made = await boardInProject(core, "Switched to");
      assert(made.board !== null);
      // Opened while the board is empty, which nothing is painted for, so the painter never has a
      // board to start on before the person is at work, however long the note takes to arrive.
      const release = core.watchBoard(made.board);
      await addNote(core, made.board, "hello");
      for (let turn = 0; turn < 8; turn++) {
        await wait(30);
        release();
        core.watchBoard(made.board)();
      }
      assertEquals(host.requests.length, 0, "nothing is painted while the person keeps opening");
      release();
      // The render window's own follow of a board it paints is not the person at work.
      core.watchBoard(made.board, "render:hidden")();
      await until(async () => (await core.readBoardPreview(made.board ?? "", "light")).preview);
      assert(host.requests.length >= 1, "painted once the person stops");
      // The wait is long next to the loop above (eight turns of 30 ms), so a turn that a busy machine
      // stretches past a short wait does not leave the painter quiet by accident: it would start a
      // picture while the person is still opening the board, and that request has no page to answer
      // it until the render window follows the board.
    },
    new PreviewHost(),
    true,
    1_500,
  );
});

Deno.test("background previews: an edit makes the picture out of date, and it is painted again", async () => {
  await withCore(async (core, host) => {
    const made = await boardInProject(core, "Edited");
    assert(made.board !== null);
    const board = made.board;
    await addNote(core, made.board, "one");
    await until(async () => (await core.readBoardPreview(board, "light")).preview);
    const first = host.requests.length;
    await addNote(core, made.board, "two");
    const painted = await until(
      () => Promise.resolve(host.requests.length > first ? true : null),
    );
    assert(painted === true, "painted again after the edit");
  });
});

Deno.test("background previews: an empty board gets no picture and no failure", async () => {
  await withCore(async (core, host) => {
    const made = await boardInProject(core, "Empty");
    assert(made.board !== null);
    await wait(900);
    assertEquals((await core.readBoardPreview(made.board, "light")).preview, null);
    assertEquals(host.requests.length, 0);
  });
});

Deno.test("background previews: a board found empty and filled later gets its picture", async () => {
  await withCore(async (core, host) => {
    const made = await boardInProject(core, "Filled later");
    assert(made.board !== null);
    const board = made.board;
    // Long enough for the painter to have found the board empty at least once.
    await wait(900);
    assertEquals(host.requests.length, 0);
    await addNote(core, board, "late");
    const got = await until(async () => (await core.readBoardPreview(board, "light")).preview);
    assert(got !== null, "the board was painted once it held a note");
  });
});

Deno.test("background previews: a board filled while the painter rests is painted soon, not at the next pass (#3973)", async () => {
  // The next pass is a minute away: only the edit itself can bring the painter back to the board.
  await withCore(
    async (core, host) => {
      const made = await boardInProject(core, "Made by an agent");
      assert(made.board !== null);
      const board = made.board;
      await wait(900);
      assertEquals(host.requests.length, 0);
      await addNote(core, board, "from an agent");
      // Well inside the minute to the next pass, so only the edit can have brought the painter back.
      const got = await eventually(
        async () => (await core.readBoardPreview(board, "light")).preview,
        "the picture of a board an agent filled",
        20_000,
        40,
      );
      assert(got !== null, "the board was painted soon after the agent filled it");
    },
    new PreviewHost(),
    true,
    120,
    60_000,
  );
});

Deno.test("background previews: battery saver holds everything back, and lifting it paints", async () => {
  await withCore(async (core, host) => {
    core.setPowerSaving(true);
    const made = await boardInProject(core, "Saver");
    assert(made.board !== null);
    const board = made.board;
    await addNote(core, made.board, "x");
    await wait(900);
    assertEquals(host.requests.length, 0);
    core.setPowerSaving(false);
    const got = await until(async () => (await core.readBoardPreview(board, "light")).preview);
    assert(got !== null);
  });
});

Deno.test("background previews: a host that will not open a window ends in a stop, and the core closes clean", async () => {
  const host = new PreviewHost();
  host.mode = "fail";
  await withCore(async (core) => {
    for (let index = 0; index < 5; index++) {
      const made = await boardInProject(core, `Board ${index}`);
      assert(made.board !== null);
      await addNote(core, made.board, "x");
    }
    await wait(1_500);
    for (const entry of core.boards()) {
      assertEquals((await core.readBoardPreview(entry.id, "light")).preview, null);
    }
  }, host);
});

Deno.test("background previews: a core with no render window paints nothing and still works", async () => {
  await withCore(
    async (core, host) => {
      const made = await boardInProject(core, "No window");
      assert(made.board !== null);
      await addNote(core, made.board, "x");
      await wait(500);
      assertEquals(host.opened, []);
      assertEquals(core.hintBoardPreview(made.board), { queued: false });
    },
    new PreviewHost(),
    false,
  );
});

Deno.test("background previews: the hint command takes a board of the shown vault, and nothing else", async () => {
  await withCore(async (core) => {
    const made = await boardInProject(core, "Hinted");
    assert(made.board !== null);
    assertEquals(await core.runCommand("app.board.preview.paint", { board: made.board }), {
      queued: true,
    });
    assertEquals(
      await core.runCommand("app.board.preview.paint", { board: "01JB8Q00000000000000000XYZ" }),
      { queued: false },
    );
    assertEquals(core.hintBoardPreview(made.board, "render-1"), { queued: false });
    for (const word of ["__proto__", "constructor", "../x", "", "x".repeat(300)]) {
      let refused = false;
      try {
        await core.runCommand("app.board.preview.paint", { board: word });
      } catch {
        refused = true;
      }
      assert(refused, word);
    }
  });
});

Deno.test("background previews: the hint command is the window's own and is not offered to agents", () => {
  const command = createRegistry().get("app.board.preview.paint");
  assertEquals(command?.kind, "app");
});

Deno.test("background previews: they are painted in the look the window reads in", async () => {
  await withCore(async (core, host) => {
    // Battery saver holds the painter while the board is made, so it cannot paint in the light
    // look it starts in before the window says it reads in the dark one, however slow the
    // machine is (#1223).
    core.setPowerSaving(true);
    const made = await boardInProject(core, "Dark screen");
    assert(made.board !== null);
    const board = made.board;
    await addNote(core, made.board, "x");
    // Home's card asks for the dark picture, so the screen is dark.
    assertEquals((await core.readBoardPreview(made.board, "dark")).preview, null);
    assertEquals(host.requests, [], "nothing was painted before the look was known");
    core.setPowerSaving(false);
    const got = await until(async () => (await core.readBoardPreview(board, "dark")).preview);
    assert(got !== null, "the dark picture was painted");
    assert(host.requests.length > 0);
    assertEquals(host.requests.map((request) => request.theme), host.requests.map(() => "dark"));
    assertEquals((await core.readBoardPreview(made.board, "light")).preview, null);
  });
});

Deno.test("background previews: a page that follows the vault hears vault.preview with the board", async () => {
  await withCore(async (core) => {
    const made = await boardInProject(core, "Heard");
    assert(made.board !== null);
    await addNote(core, made.board, "x");
    const vault = snapshotOf(await core.snapshot()).vault?.id;
    assert(vault !== undefined);
    const page = new PageBridge(core);
    await follow(page, `vault/${vault}`);
    const cursor = await cursorNow(page);
    const event = await nextEvent(page, cursor, "vault.preview");
    assertEquals(event.data, { board: made.board });
    page.close();
  });
});
