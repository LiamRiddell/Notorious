/**
 * @module
 * Where a person last looked at a board, on a real core with its vault and history workers (#4330,
 * ADR-0719): what a person is told changed after they closed a board, walked away from it, quit,
 * or lost the app to a crash, and who may move the mark. The rules on their own, with every
 * failure, are in `lastLookedRules.test.ts`.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import type { RunnerScope } from "@notorious/mcp-gateway";
import {
  type BoardPoint,
  type ChangedWriter,
  LOOK_SINCE,
  type LookSign,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { isNotoriousError, NotFoundError } from "@notorious/validation/errors";
import { KvAppState, MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { LOOK_AWAY_MS, LOOK_SAVE_MS, lookKey, readLookMark } from "../src/lastLooked.ts";
import { HISTORY_STAND_INS } from "./historyStandIns.ts";
import { boardInProject } from "./projectKit.ts";
import { OPEN_TICKET } from "./ticketStandIn.ts";

const SAM: ChangedWriter = { kind: "person", name: "Sam" };
const RESEARCH: ChangedWriter = { kind: "agent", name: "Research" };

/**
 * The scope of the agent "Research", which may use every board of its vault.
 */
const SCOPE: RunnerScope = {
  groups: null,
  boards: "all",
  name: "Research",
  thread: "",
  ticket: OPEN_TICKET,
};

/**
 * Sam's device: a core that can be quit and started again on the same settings and files, a clock
 * the test moves on, and the board "Plan" of the vault "Trip" on screen.
 */
class SamsDevice {
  readonly appState = new MemoryAppState();
  readonly #root: string;
  #ms = 1_800_000_000_000;
  #core: AppCore | null = null;
  vault = "";
  board = "";

  constructor(root: string) {
    this.#root = root;
  }

  get core(): AppCore {
    return present(this.#core);
  }

  get documents(): string {
    return join(this.#root, "Documents");
  }

  passes(ms: number): void {
    this.#ms += ms;
  }

  async start(): Promise<void> {
    this.#core = await AppCore.start({
      appState: this.appState,
      person: "Sam",
      defaultLocation: this.documents,
      pluginCommands: [HISTORY_STAND_INS],
      lookClock: { wall: () => this.#ms, steady: () => this.#ms },
    }, () => newId());
  }

  async quit(): Promise<void> {
    const core = this.#core;
    this.#core = null;
    await core?.close();
  }

  async restart(): Promise<void> {
    await this.quit();
    await this.start();
    assertEquals(await this.core.reopenLast(), true);
  }

  async signs(sign: LookSign, board: string = this.board, window?: string) {
    const answer = await this.core.runCommand("app.history.look", { board, sign }, null, window);
    return sinceOf(answer);
  }

  async opens(board: string = this.board): Promise<BoardPoint | null> {
    await this.core.openBoard(board);
    return await this.signs("open", board);
  }

  async clears(point: BoardPoint): Promise<BoardPoint | null> {
    const input = { board: this.board, point };
    return sinceOf(await this.core.runCommand("app.history.look.clear", input));
  }

  async takesBack(): Promise<BoardPoint | null> {
    return sinceOf(
      await this.core.runCommand("app.history.look.restore", { board: this.board }),
    );
  }

  async adds(writer: ChangedWriter, ...ids: string[]): Promise<void> {
    const client = new CollaborationClient(await this.core.connectAgent(this.board, this.vault));
    try {
      await client.hello(writer);
      await client.subscribe(this.board);
      for (const id of ids) {
        const block = { id, kind: "note", x: 0, y: 0, w: 200, h: 200 };
        const reply = await client.run(this.board, [
          { command: "board.block.add", input: { block } },
        ]);
        assertEquals(reply.type, "done", JSON.stringify(reply));
      }
    } finally {
      client.close();
    }
  }

  /**
   * What changed after `since`, and the point the list was read at.
   */
  async lists(since: BoardPoint | null) {
    const page = await this.core.changedSince(
      this.board,
      present(since),
      { until: null, from: 0, count: 50 },
      SAM,
    );
    return { items: page.rows.map((row) => row.item).sort(), point: page.point };
  }

  /**
   * The entry of "Plan" in the vault's tree.
   */
  async entry() {
    const { entries } = await this.core.snapshot();
    return present(entries.find((entry) => entry.documentId === this.board));
  }

  async kept(board: string = this.board, vault: string = this.vault) {
    return readLookMark(await this.appState.getSetting(lookKey(vault, board)));
  }
}

function sinceOf(answer: unknown): BoardPoint | null {
  const read = check(LOOK_SINCE, answer);
  assert(read.ok, JSON.stringify(answer));
  return read.value.since;
}

async function withSam(run: (sam: SamsDevice) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-looked-" }));
  const sam = new SamsDevice(root);
  try {
    await sam.start();
    sam.vault = present((await sam.core.createVault("Trip", sam.documents)).vault).id;
    sam.board = present((await boardInProject(sam.core, "Plan")).board);
    await run(sam);
  } finally {
    try {
      await sam.quit();
    } finally {
      await removeWithRetry(root);
    }
  }
}

/**
 * Leaves "Plan" with three changes by "Research" that Sam hasn't looked at, and answers where the
 * list starts.
 */
async function threeChanges(sam: SamsDevice): Promise<BoardPoint> {
  await sam.opens();
  await sam.signs("leave");
  await sam.adds(RESEARCH, "one", "two", "three");
  return present(await sam.opens());
}

Deno.test("Closing a board leaves the mark there", () =>
  withSam(async (sam) => {
    await sam.opens();
    await sam.adds(SAM, "mine");
    await sam.signs("leave");
    sam.passes(8 * 60 * LOOK_SAVE_MS * 2);
    await sam.adds(RESEARCH, "found");
    assertEquals((await sam.lists(await sam.opens())).items, ["found"]);
  }));

Deno.test("A board left open with nobody at it counts as away", () =>
  withSam(async (sam) => {
    await sam.opens();
    await sam.adds(RESEARCH, "found");
    sam.passes(LOOK_AWAY_MS);
    assertEquals((await sam.lists(await sam.signs("input"))).items, ["found"]);
  }));

Deno.test("Changes made while I am working are not saved up as news", () =>
  withSam(async (sam) => {
    await sam.opens();
    await sam.adds(RESEARCH, "watched");
    sam.passes(LOOK_SAVE_MS / 2);
    assertEquals(await sam.signs("input"), null);
    await sam.signs("leave");
    assertEquals(await sam.opens(), null);
  }));

Deno.test("A half-read list is kept", () =>
  withSam(async (sam) => {
    const since = await threeChanges(sam);
    await sam.restart();
    await sam.adds(RESEARCH, "four");
    const again = await sam.opens();
    assertEquals(again, since);
    assertEquals((await sam.lists(again)).items, ["four", "one", "three", "two"]);
  }));

Deno.test("Clearing starts again from now", () =>
  withSam(async (sam) => {
    const { point } = await sam.lists(await threeChanges(sam));
    assertEquals(await sam.clears(point), null);
    assertEquals(await sam.signs("input"), null);
    await sam.restart();
    assertEquals(await sam.opens(), null);
  }));

Deno.test("A crash never hides a change", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-look-kill-" }));
  const data = join(root, "app data");
  const location = join(root, "Documents");
  const script = new URL("./fixtures/killAfterLook.ts", import.meta.url);
  try {
    const child = new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", script.href, data, location],
      stdout: "piped",
      stderr: "inherit",
    }).spawn();
    let printed = "";
    try {
      // The board is the one line it prints, once the note is made.
      for await (const text of child.stdout.pipeThrough(new TextDecoderStream())) {
        printed += text;
        if (printed.includes("\n")) break;
      }
    } finally {
      child.kill("SIGKILL");
      await child.status;
    }
    const plan = printed.trim();
    const appState = await KvAppState.open(data);
    const core = await AppCore.start({
      appState,
      person: "Sam",
      defaultLocation: location,
      journalFolder: join(data, "journal"),
      pluginCommands: [HISTORY_STAND_INS],
    }, () => newId());
    try {
      assertEquals(await core.reopenLast(), true);
      await core.openBoard(plan);
      const since = sinceOf(
        await core.runCommand("app.history.look", { board: plan, sign: "open" }),
      );
      const page = { until: null, from: 0, count: 50 };
      const listed = await core.changedSince(plan, present(since), page, SAM);
      assertEquals(listed.rows.map((row) => row.item), ["found"]);
    } finally {
      await core.close();
      appState.close?.();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("A board I never opened has no list", () =>
  withSam(async (sam) => {
    await sam.adds(RESEARCH, "found");
    assertEquals(await sam.opens(), null);
    assertEquals((await sam.kept())?.standing, false);
  }));

Deno.test("A damaged mark is the same as none", () =>
  withSam(async (sam) => {
    await sam.appState.setSetting(lookKey(sam.vault, sam.board), '{"point":{"heads":["1@');
    await sam.adds(RESEARCH, "before");
    assertEquals(await sam.opens(), null);
    assertEquals((await sam.kept())?.standing, false);
    await sam.signs("leave");
    await sam.adds(RESEARCH, "after");
    assertEquals((await sam.lists(await sam.opens())).items, ["after"]);
  }));

Deno.test("An agent can't read or move my mark", () =>
  withSam(async (sam) => {
    const since = await threeChanges(sam);
    const mark = await sam.kept();
    const { point } = await sam.lists(since);
    const board = sam.board;
    for (
      const [name, input] of [
        ["app.history.look", { board, sign: "open" }],
        ["app.history.look.clear", { board, point }],
        ["app.history.look.restore", { board }],
      ] as const
    ) {
      await assertRejects(
        () => sam.core.runAgentCommand(name, input, null, SCOPE, "key-1"),
        NotFoundError,
        "is not a vault command",
      );
    }
    assertEquals(await sam.kept(), mark);
  }));

Deno.test("quitting within 30 s of a sign saves what was seen, with no word from the page", () =>
  withSam(async (sam) => {
    await sam.opens();
    await sam.adds(RESEARCH, "watched");
    sam.passes(LOOK_SAVE_MS - 1);
    assertEquals(await sam.signs("input"), null);
    await sam.restart();
    assertEquals(await sam.opens(), null);
  }));

Deno.test("moving to another vault saves what was seen, though the page says so late", () =>
  withSam(async (sam) => {
    await sam.opens();
    await sam.adds(RESEARCH, "watched");
    await sam.core.createVault("Work", sam.documents);
    await sam.signs("leave");
    const trip = present(await sam.appState.getVault(sam.vault));
    await sam.core.openVault(trip.path);
    assertEquals(await sam.opens(), null);
  }));

Deno.test("each window moves only the marks of the vault it shows", () =>
  withSam(async (sam) => {
    const trip = present(await sam.appState.getVault(sam.vault));
    await sam.opens();
    await sam.core.createVault("Work", sam.documents);
    await sam.core.openWindow("window-2", trip.id, trip.path);
    const before = await sam.kept();
    // The first window shows "Work", which holds no board "Plan".
    assertEquals(await sam.signs("open"), null);
    assertEquals(await sam.kept(), before);
    await sam.core.openBoard(sam.board);
    assertEquals(await sam.signs("open", sam.board, "window-2"), null);
    await sam.adds(RESEARCH, "found");
    await sam.core.closeWindow("window-2");
    await sam.core.openVault(trip.path);
    assertEquals(await sam.opens(), null);
  }));

Deno.test("a clearing is taken back until the board closes, not after", () =>
  withSam(async (sam) => {
    const since = await threeChanges(sam);
    const { point } = await sam.lists(since);
    assertEquals(await sam.clears(point), null);
    assertEquals(await sam.takesBack(), since);
    assertEquals(await sam.clears(point), null);
    await sam.signs("leave");
    assertEquals(await sam.opens(), null);
    assertEquals(await sam.takesBack(), null);
  }));

Deno.test("a change made after the list was read stays listed when it is cleared", () =>
  withSam(async (sam) => {
    const { point } = await sam.lists(await threeChanges(sam));
    await sam.adds(RESEARCH, "four");
    assertEquals((await sam.lists(await sam.clears(point))).items, ["four"]);
  }));

Deno.test("clearing at a point the board doesn't hold is refused and the list stays", () =>
  withSam(async (sam) => {
    const since = await threeChanges(sam);
    const refused = await assertRejects(() => sam.clears({ heads: ["9@9"], at: 0 }));
    assert(isNotoriousError(refused, "core.point-not-held"), String(refused));
    assertEquals(await sam.signs("input"), since);
  }));

Deno.test("deleting a board removes its mark, and putting it back does not bring it back", () =>
  withSam(async (sam) => {
    await threeChanges(sam);
    const removal = present((await sam.core.remove((await sam.entry()).id)).removal);
    await sam.core.restore(removal);
    assertEquals(await sam.opens(), null);
    assertEquals((await sam.kept())?.standing, false);
  }));

Deno.test("deleting a project removes the marks of every board in it", () =>
  withSam(async (sam) => {
    await sam.opens();
    const project = present((await sam.entry()).parent);
    await sam.core.remove(project);
    // Letting the vault go waits for what was asked of its marks.
    await sam.quit();
    assertEquals(await sam.kept(), null);
  }));

Deno.test("forgetting a vault that is not open removes its marks and leaves the others", () =>
  withSam(async (sam) => {
    await sam.opens();
    const work = present((await sam.core.createVault("Work", sam.documents)).vault).id;
    const other = present((await boardInProject(sam.core, "Other")).board);
    await sam.opens(other);
    await sam.core.forgetVault(sam.vault);
    assertEquals(await sam.kept(), null);
    assert(await sam.kept(other, work) !== null);
  }));
