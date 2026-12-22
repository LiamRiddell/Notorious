/**
 * @module
 * An agent's picture through the Core API end to end (#660, ADR-0142): the core sends
 * `board.image.request` only on the topic of a board a window follows, the window's
 * `board.image.answer` settles the agent's call, and a board no window shows, a board the window
 * stopped following, or a core closing refuses `no_board` rather than leaving the agent waiting.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { IMAGE_REQUEST } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { COPY_IMAGE_COMMAND } from "../src/imageRequests.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { cursorNow, follow, nextEvent } from "../testing.ts";

const PICTURE = { data: "iVBORw==", width: 400, height: 240, scale: 2, scaledDown: false };

/**
 * A core with a vault open and `boards` boards in it, and a bridge to it.
 */
async function withBoards(
  boards: number,
  run: (core: AppCore, bridge: PageBridge, made: string[]) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-images-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Images", join(root, "Documents"));
    const made: string[] = [];
    for (let index = 0; index < boards; index++) {
      const created = await boardInProject(core, `Board ${index}`);
      assert(created.board !== null);
      made.push(created.board);
    }
    await run(core, bridge, made);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

let messageId = 1;

/**
 * Stops following `topic`, failing when the core refuses.
 */
async function leave(bridge: PageBridge, topic: string): Promise<void> {
  const reply = await bridge.receive({ type: "unsubscribe", id: messageId++, topic });
  assert(reply.ok);
}

Deno.test("agent images: the window following the board is asked, and its answer settles the call", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    await follow(bridge, `board/${board}`);
    const cursor = await cursorNow(bridge);
    const asked = core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"], scale: 3 }, null);
    const event = await nextEvent(bridge, cursor, "board.image.request");
    assertEquals(event.topic, `board/${board}`);
    const request = IMAGE_REQUEST.read(event.data, "request");
    assertEquals([request.board, request.blocks, request.scale], [board, ["n1"], 3]);
    const reply = await bridge.call("board.image.answer", {
      request: request.request,
      image: PICTURE,
      refusal: null,
    });
    assert(reply.ok);
    assertEquals(await asked, { ok: true, image: PICTURE });
  });
});

Deno.test("agent images: a board no window shows, or stopped showing, is refused no_board", async () => {
  await withBoards(2, async (core, bridge, [shown = "", other = ""]) => {
    const before = await core.agentRender(COPY_IMAGE_COMMAND, shown, { blocks: ["n1"] }, null);
    assert(!before.ok && before.code === "no_board");
    await follow(bridge, `board/${shown}`);
    const elsewhere = await core.agentRender(COPY_IMAGE_COMMAND, other, { blocks: ["n1"] }, null);
    assert(!elsewhere.ok && elsewhere.code === "no_board");
    await leave(bridge, `board/${shown}`);
    const after = await core.agentRender(COPY_IMAGE_COMMAND, shown, { blocks: ["n1"] }, null);
    assert(!after.ok && after.code === "no_board");
  });
});

Deno.test("agent images: the window's refusal reaches the agent, and a second answer changes nothing", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    await follow(bridge, `board/${board}`);
    const cursor = await cursorNow(bridge);
    const asked = core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["gone"] }, null);
    const event = await nextEvent(bridge, cursor, "board.image.request");
    const { request } = IMAGE_REQUEST.read(event.data, "request");
    const refusal = {
      code: "missing" as const,
      message: "none of the blocks named is on the board",
    };
    assert((await bridge.call("board.image.answer", { request, image: null, refusal })).ok);
    assertEquals(await asked, { ok: false, ...refusal });
    // The same answer again, or one to a request never made, is taken and changes nothing.
    assert(
      (await bridge.call("board.image.answer", { request, image: PICTURE, refusal: null })).ok,
    );
    const never = { request: "never-asked", image: PICTURE, refusal: null };
    assert((await bridge.call("board.image.answer", never)).ok);
  });
});

Deno.test("agent images: closing the core refuses a picture still waiting", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-images-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Images", join(root, "Documents"));
    const created = await boardInProject(core, "Board");
    assert(created.board !== null);
    await follow(bridge, `board/${created.board}`);
    const asked = core.agentRender(COPY_IMAGE_COMMAND, created.board, { blocks: ["n1"] }, null);
    bridge.close();
    await core.close();
    const outcome = await asked;
    assert(!outcome.ok && outcome.code === "no_board");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("hostile: a malformed answer from the page is refused and settles nothing", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    await follow(bridge, `board/${board}`);
    const cursor = await cursorNow(bridge);
    const asked = core.agentRender(COPY_IMAGE_COMMAND, board, { blocks: ["n1"] }, null);
    const event = await nextEvent(bridge, cursor, "board.image.request");
    const { request } = IMAGE_REQUEST.read(event.data, "request");
    const answers: unknown[] = [
      { request, image: { ...PICTURE, data: "<svg onload=alert(1)>" }, refusal: null },
      { request, image: { ...PICTURE, width: 0 }, refusal: null },
      { request, image: null, refusal: { code: "constructor", message: "x" } },
      { request, image: PICTURE, refusal: null, extra: true },
      ...PROTOTYPE_WORDS.map((word) => ({ request, image: PICTURE, refusal: null, [word]: 1 })),
      null,
    ];
    await expectPrototypeUntouched(async () => {
      for (const answer of answers) {
        const reply = await bridge.call("board.image.answer", answer);
        assert(!reply.ok, JSON.stringify(answer)?.slice(0, 80));
      }
    });
    // The call still waits for a real answer.
    assert(
      (await bridge.call("board.image.answer", { request, image: PICTURE, refusal: null })).ok,
    );
    assertEquals(await asked, { ok: true, image: PICTURE });
  });
});
