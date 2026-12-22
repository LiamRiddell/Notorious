/**
 * @module
 * A picture of a board no window shows, painted by a hidden render window (#564, ADR-0273), end to
 * end through the real core: a stand-in page opens the window's bridge, follows its board and
 * answers the picture requests, as the real page does. The render window only reads; it never
 * keeps a visible window from a vault, is never given a name a person's window could have, and
 * ends with its picture. Hostile: a board the vault does not hold, input too large for any window,
 * a host that fails or refuses, a window closing mid-picture, writes and other boards asked of the
 * render window, names that are not names, concurrent pictures of two boards, and prototype names.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { IMAGE_REQUEST } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { COPY_IMAGE_COMMAND, NO_WINDOW } from "../src/imageRequests.ts";
import { PageBridge } from "../src/pageBridge.ts";
import type { RenderLimits } from "../src/renderHost.ts";
import type { RenderOpenOutcome, RenderPort } from "../src/renderPort.ts";
import { SessionRefusal } from "../src/windowSession.ts";
import { cursorNow, follow, nextEvent, snapshotOf } from "../testing.ts";
import { assertFasterThan } from "#test-kit";

const PICTURE = { data: "iVBORw==", width: 400, height: 240, scale: 2, scaledDown: false };

/**
 * A host whose hidden windows run a stand-in page: it reads the app state, follows the board the
 * state names and answers each picture request, unless told to do otherwise.
 */
class StandInHost implements RenderPort {
  available = true;
  mode: "answer" | "silent" | "fail" | "refuse" = "answer";
  readonly opened: string[] = [];
  readonly closed: string[] = [];
  readonly bridges = new Map<string, PageBridge>();
  opening = 0;
  mostOpen = 0;
  /**
   * How long the stand-in page takes to paint each picture, as a large board takes.
   */
  delayMs = 0;
  /**
   * The cores' windows each bridge belongs to, so a test can ask the render window things.
   */
  core: AppCore | null = null;

  open(window: string): Promise<RenderOpenOutcome> {
    if (this.mode === "refuse") return Promise.resolve({ kind: "refused", reason: "open_failed" });
    if (this.mode === "fail") return Promise.reject(new Error("the shell could not open it"));
    const core = this.core;
    if (core === null) return Promise.resolve({ kind: "refused", reason: "unavailable" });
    this.opened.push(window);
    const bridge = new PageBridge(core, { window });
    this.bridges.set(window, bridge);
    this.opening++;
    this.mostOpen = Math.max(this.mostOpen, this.bridges.size);
    void this.#page(bridge);
    return Promise.resolve({ kind: "opened" });
  }

  close(window: string): Promise<void> {
    this.closed.push(window);
    this.bridges.get(window)?.close();
    this.bridges.delete(window);
    return Promise.resolve();
  }

  /**
   * What the page does: state, then the board topic, then answers.
   */
  async #page(bridge: PageBridge): Promise<void> {
    try {
      const state = await bridge.call("app.state");
      if (!state.ok) return;
      const vault = snapshotOf(state.value).vault?.board;
      if (typeof vault !== "string") return;
      let cursor = await cursorNow(bridge);
      await follow(bridge, `board/${vault}`);
      while (true) {
        const { events, cursor: next } = await bridge.next(cursor);
        cursor = next;
        for (const event of events) {
          if (event.name !== "board.image.request" || this.mode === "silent") continue;
          const request = IMAGE_REQUEST.read(event.data, "request");
          if (this.delayMs > 0) await new Promise((done) => setTimeout(done, this.delayMs));
          await bridge.call("board.image.answer", {
            request: request.request,
            image: PICTURE,
            refusal: null,
          });
        }
      }
    } catch {
      // The bridge closed: the window is gone.
    }
  }
}

/**
 * A core with a vault and `boards` boards, and a stand-in host for hidden windows.
 */
async function withRender(
  boards: number,
  run: (
    core: AppCore,
    host: StandInHost,
    made: string[],
    vault: string,
    root: string,
  ) => Promise<void>,
  host: StandInHost = new StandInHost(),
  limits: Partial<RenderLimits> = {},
): Promise<void> {
  // A core with the stand-in host, a vault and its boards, then the test's own steps.
  const root = await Deno.makeTempDir({ prefix: "notorious-render-" });
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      renders: host,
      renderLimits: limits,
    },
    () => newId(),
  );
  host.core = core;
  try {
    const opened = await core.createVault("Render", join(root, "Documents"));
    const made: string[] = [];
    for (let index = 0; index < boards; index++) {
      const created = await boardInProject(core, `Board ${index}`);
      assert(created.board !== null);
      made.push(created.board);
    }
    await run(core, host, made, opened.vault?.id ?? "", root);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

Deno.test("render windows: a board no window shows is painted by a hidden window, which is gone after", async () => {
  await withRender(1, async (core, host, [board = ""], vault) => {
    const got = await core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
    assertEquals(got, { ok: true, image: PICTURE });
    assertEquals(host.opened, ["render-1"]);
    assert(core.hasWindow("render-1"));
    assertEquals(core.renderBoardOf("render-1"), board);
    await wait(2_300);
    assertEquals(host.closed, ["render-1"]);
    assert(!core.hasWindow("render-1"));
    assertEquals(core.windowVault("main"), vault);
  });
});

Deno.test("render windows: the whole board is exported through the render window", async () => {
  await withRender(1, async (core, host, [board = ""], vault) => {
    const wrote = await core.run(
      board,
      [{
        command: "board.block.add",
        input: { block: { id: newId(), kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hi" } },
      }],
      null,
      null,
    );
    assert(wrote.ok, JSON.stringify(wrote));
    // The write reaches the board a moment after it is answered; wait until the board holds it.
    for (let tries = 0; tries < 100; tries++) {
      if ((await core.openBoard(board)).blocks.length > 0) break;
      await wait(50);
    }
    const got = await core.agentRender("board.export.image", board, {}, vault);
    assert(got.ok && "image" in got, JSON.stringify(got));
    assertEquals(host.opened.length, 1);
  });
});

Deno.test("render windows: a window that shows the board paints it as before, and no hidden window opens", async () => {
  await withRender(1, async (core, host, [board = ""], vault) => {
    const page = new PageBridge(core);
    await follow(page, `board/${board}`);
    const cursor = await cursorNow(page);
    const asked = core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
    const event = await nextEvent(page, cursor, "board.image.request");
    const request = IMAGE_REQUEST.read(event.data, "request");
    await page.call("board.image.answer", {
      request: request.request,
      image: PICTURE,
      refusal: null,
    });
    assertEquals(await asked, { ok: true, image: PICTURE });
    assertEquals(host.opened, []);
    page.close();
  });
});

Deno.test("render windows: a picture asked in the linger holds the window until it is painted (#564)", async () => {
  const host = new StandInHost();
  await withRender(
    1,
    async (core, _host, [board = ""], vault) => {
      // The first picture is answered at once and starts the 100 ms linger.
      assert((await core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault)).ok);
      // A large board takes three times the linger to paint; the linger must not close the window
      // under it, as it did when a request found the window showing the board and took no lease.
      host.delayMs = 300;
      const second = await core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
      assertEquals(second, { ok: true, image: PICTURE });
      assertEquals(host.opened.length, 1);
      host.delayMs = 0;
      await wait(400);
      assertEquals(host.closed, ["render-1"]);
    },
    host,
    { lingerMs: 100 },
  );
});

Deno.test("render windows: pictures arriving one after another while one is slow all succeed", async () => {
  const host = new StandInHost();
  host.delayMs = 150;
  await withRender(
    1,
    async (core, _host, [board = ""], vault) => {
      for (let round = 0; round < 4; round++) {
        const got = await core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
        assert(got.ok, `round ${round}: ${JSON.stringify(got)}`);
      }
      assertEquals(host.opened.length, 1);
    },
    host,
    { lingerMs: 60 },
  );
});

Deno.test("render windows: four pictures at once share one window", async () => {
  await withRender(1, async (core, host, [board = ""], vault) => {
    const all = await Promise.all(
      [1, 2, 3, 4].map(() =>
        core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault)
      ),
    );
    assert(all.every((one) => one.ok));
    assertEquals(host.opened.length, 1);
  });
});

Deno.test("render windows: pictures of two boards at once are painted one window at a time", async () => {
  await withRender(2, async (core, host, [first = "", second = ""], vault) => {
    const both = await Promise.all([
      core.agentRender(COPY_IMAGE_COMMAND, first, { blocks: ["n1"] }, vault),
      core.agentRender(COPY_IMAGE_COMMAND, second, { blocks: ["n1"] }, vault),
    ]);
    assert(both.every((one) => one.ok));
    assertEquals(host.opened.length, 2);
    assertEquals(host.mostOpen, 1);
  });
});

Deno.test("render windows: a render window only reads its own board", async () => {
  await withRender(2, async (core, host, [board = "", other = ""], vault) => {
    // The page never answers, so the window stays open while it is asked for things.
    host.mode = "silent";
    const waiting = core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
    await wait(300);
    const bridge = host.bridges.get("render-1");
    assert(bridge !== undefined);
    const writes = [
      ["board.run", { board, commands: [], note: null }],
      ["command.run", { command: "vault.board.create", input: { name: "x" } }],
      ["board.presence", { board }],
      ["thread.post", { thread: board, text: "hi", kind: "note" }],
      ["app.vault.open", {}],
    ] as const;
    // Nothing that writes or reads another board is answered.
    for (const [name, params] of writes) {
      const reply = await bridge.call(name, params);
      assert(!reply.ok, `${name} was answered`);
    }
    const sub = await bridge.receive({
      type: "subscribe",
      id: 9_001,
      topic: `board/${other}`,
      after: null,
    });
    assert(!sub.ok);
    const thread = await bridge.receive({
      type: "subscribe",
      id: 9_002,
      topic: `thread/${board}`,
      after: null,
    });
    assert(!thread.ok);
    assert((await bridge.call("app.state")).ok);
    await core.renderWindowClosed("render-1");
    assert(!(await waiting).ok);
  });
});

Deno.test("render windows: a board the vault does not hold is refused, and no window stays open", async () => {
  await withRender(1, async (core, host, [board = ""], vault) => {
    for (const name of ["01NOSUCHBOARD00000000000000", "__proto__", "constructor", "../.."]) {
      const got = await core.agentRender(COPY_IMAGE_COMMAND, name, { blocks: ["n1"] }, vault);
      assert(!got.ok && got.code === "no_board", name);
    }
    const other = await core.agentRender(
      COPY_IMAGE_COMMAND,
      board,
      { blocks: ["n1"] },
      "01NOSUCHVAULT0000000000000",
    );
    assert(!other.ok && other.code === "no_board");
    assertEquals(host.bridges.size, 0);
    assert(!core.hasWindow("render-1"));
  });
});

Deno.test("render windows: input no window could paint opens no window", async () => {
  await withRender(1, async (core, host, [board = ""], vault) => {
    const blocks = Array.from({ length: 10_001 }, () => newId());
    const huge = await core.agentRender(COPY_IMAGE_COMMAND, board, { blocks }, vault);
    assert(!huge.ok && huge.code === "invalid");
    const wrong = await core.agentRender(
      COPY_IMAGE_COMMAND,
      board,
      { blocks: ["n1"], scale: 99 },
      vault,
    );
    assert(!wrong.ok && wrong.code === "invalid");
    const unknown = await core.agentRender("board.clipboard.copy_everything", board, {}, vault);
    assert(!unknown.ok && unknown.code === "invalid");
    assertEquals(host.opened, []);
  });
});

Deno.test("render windows: a host that fails or refuses is an honest no_board with nothing left behind", async () => {
  for (const mode of ["fail", "refuse"] as const) {
    const host = new StandInHost();
    host.mode = mode;
    await withRender(1, async (core, _host, [board = ""], vault) => {
      const got = await core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
      assert(!got.ok && got.code === "no_board");
      assert(!core.hasWindow("render-1"));
    }, host);
  }
});

Deno.test("render windows: a core whose host has no hidden windows refuses as it always did", async () => {
  const host = new StandInHost();
  host.available = false;
  await withRender(1, async (core, _host, [board = ""], vault) => {
    const got = await core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
    assert(!got.ok && got.code === "no_board" && got.message === NO_WINDOW);
  }, host);
});

Deno.test("render windows: a window that closes mid-picture refuses the picture at once", async () => {
  const host = new StandInHost();
  host.mode = "silent";
  await withRender(1, async (core, _host, [board = ""], vault) => {
    const waiting = core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
    await wait(300);
    const started = performance.now();
    core.renderWindowClosed("render-1");
    const got = await waiting;
    assert(!got.ok && got.code === "no_board");
    assertFasterThan(performance.now() - started, 2_000, "the time limit");
    assert(!core.hasWindow("render-1"));
  }, host);
});

Deno.test("render windows: a render name is no name a person's window may take", async () => {
  await withRender(1, async (core, _host, [board = ""], vault) => {
    for (const name of ["render-1", "render-77", "render-999999999"]) {
      await core.openWindow(name, vault, "x").then(
        () => assert(false, name),
        (error) => assert(error instanceof SessionRefusal && error.reason === "bad_window"),
      );
    }
    await core.openRender("main", vault, board).then(() => assert(false), () => {});
    await core.openRender("render-x", vault, board).then(() => assert(false), () => {});
  });
});

Deno.test("render windows: a render window never keeps a visible window from the vault it paints", async () => {
  await withRender(1, async (core, host, [board = ""], vault) => {
    host.mode = "silent";
    const waiting = core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
    await wait(300);
    // The first window still shows the vault, and the snapshot it is answered is its own.
    assertEquals(core.windowVault("main"), vault);
    assertEquals((await core.snapshot()).vault?.id, vault);
    // The render window's own snapshot names the one board, and no board is remembered as shown.
    assertEquals((await core.snapshot("render-1")).vault?.board, board);
    core.renderWindowClosed("render-1");
    await waiting;
    assertEquals((await core.snapshot()).vault?.board, null);
  });
});

Deno.test("render windows: a vault moved while its window renders refuses honestly", async () => {
  await withRender(1, async (core, _host, [board = ""], vault, root) => {
    const folder = (await core.snapshot()).vault?.path ?? "";
    // The core keeps a vault by its canonical path, so the temp folder is compared by its own:
    // the runner's temp folder is a short name (RUNNER~1) that resolves to a longer one.
    assert(folder.startsWith(await Deno.realPath(root)));
    await Deno.remove(join(folder, "notorious.json")).catch(() => {});
    const got = await core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, vault);
    assert(!got.ok);
  });
});
