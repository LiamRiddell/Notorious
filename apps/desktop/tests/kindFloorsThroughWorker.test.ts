/**
 * @module
 * The vault's plugin floors gate the app's own board worker (#1717, ADR-0408 §1), the one composed
 * with the plugin packages' model parts: a board opened with its vault's floors refuses, with
 * `update_required` and the update words, every edit of a block whose plugin this build runs below
 * the floor, from a person, an agent and a run alike, and still takes a move; a board of a vault
 * that set no floor, on the same worker, keeps working.
 */
import "../workers/composedModel.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { Board } from "@notorious/model";
import { CollaborationClient, portTransport } from "@notorious/collaboration-server";
import { THREAD_SPECIFICATIONS, workerOptions } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { removeWithRetry } from "#test-kit";

const FLOORED = "01JB8Q00000000000000000FAA";
const FREE = "01JB8Q00000000000000000FBB";

/**
 * A board holding a frame, as the vault worker hands it over.
 */
function framed(): Uint8Array {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 800, h: 600, title: "Q3" });
  board.commit("a frame");
  return board.document.exportSnapshot();
}

/**
 * The app's board worker, in the board worker's fence, with the boards it was asked to open and
 * the ports each keeps its batches on.
 */
async function startWorker() {
  const specification = THREAD_SPECIFICATIONS.find((thread) => thread.role === "board");
  assert(specification !== undefined);
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-floors-" }));
  const given = { vault: root, searchIndex: root, exportFolder: root, journal: root };
  const module = BOARD_WORKER_URL;
  const worker = new Worker(module, workerOptions({ ...specification, module }, given));
  const ports: MessagePort[] = [];
  let next = 1;
  // Opens `board`, each batch kept and told kept as the vault worker does.
  const open = (board: string, extra: Record<string, unknown>) => {
    const vault = new MessageChannel();
    let kept = 0;
    vault.port1.onmessage = () => vault.port1.postMessage({ kept: kept += 1 });
    ports.push(vault.port1);
    const id = next++;
    // Answers the type of the worker's reply to this open.
    const opened = new Promise<string>((done) => {
      worker.addEventListener("message", (event) => {
        if (event.data?.id === id) done(String(event.data?.type));
      });
    });
    const message = { type: "collaboration.open", id, board, state: framed(), relationships: null };
    worker.postMessage({ ...message, plugins: ["notes", "frames"], ...extra }, [vault.port2]);
    return opened;
  };
  // A writer of `kind`, connected and subscribed the way the core connects a client.
  const writer = async (board: string, kind: "person" | "agent") => {
    const channel = new MessageChannel();
    worker.postMessage({ type: "collaboration.connect" }, [channel.port2]);
    const client = new CollaborationClient(portTransport(channel.port1));
    await client.hello({ kind, name: kind === "agent" ? "Research agent" : "Sam" });
    await client.subscribe(board);
    return client;
  };
  const close = async () => {
    for (const port of ports) port.close();
    worker.terminate();
    await removeWithRetry(root);
  };
  return { open, writer, close };
}

/**
 * Renames frame `f1` on `board` as `client`, answering the refusal's code and words, or `done`.
 */
async function rename(client: CollaborationClient, board: string) {
  const reply = await client.run(board, [{
    command: "board.block.rename",
    input: { id: "f1", title: "Renamed" },
  }]);
  return reply.type === "refused" ? { code: reply.code, message: reply.message } : { code: "done" };
}

Deno.test("kind floors: the app's board worker refuses an outdated plugin's block an edit, and takes a move", async () => {
  const { open, writer, close } = await startWorker();
  try {
    // The vault of one board sets the frames floor above any version this build runs.
    const opened = await open(FLOORED, { floors: new Map([["frames", 500]]) });
    assertEquals(opened, "collaboration.opened");
    await open(FREE, {});
    const person = await writer(FLOORED, "person");
    const agent = await writer(FLOORED, "agent");
    for (const [kind, client] of [["person", person], ["agent", agent]] as const) {
      const refused = await rename(client, FLOORED);
      assertEquals(refused.code, "update_required", kind);
      assertStringIncludes(refused.message ?? "", "frames plugin");
      assertStringIncludes(refused.message ?? "", "update Notorious to work with it");
    }
    // A move writes only its own fields, so it still goes through.
    const moved = await person.run(FLOORED, [{
      command: "board.block.move",
      input: { id: "f1", x: 10, y: 10 },
    }]);
    assertEquals(moved.type, "done");
    person.close();
    agent.close();
    // A board of a vault that set no floor, on the same worker, keeps working.
    const other = await writer(FREE, "person");
    assertEquals((await rename(other, FREE)).code, "done");
    other.close();
  } finally {
    await close();
  }
});

Deno.test("kind floors: the app's board worker refuses floors it cannot read, and opens the next board", async () => {
  const { open, close } = await startWorker();
  try {
    const refused = await open(FLOORED, { floors: { frames: 500 } });
    assertEquals(refused, "error");
    const opened = await open(FREE, { floors: new Map() });
    assertEquals(opened, "collaboration.opened");
  } finally {
    await close();
  }
});
