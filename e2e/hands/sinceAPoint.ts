/**
 * @module
 * The hands of a scenario about what others changed since a point (#4327, ADR-0712): the point it
 * took, the page it was answered, a second person on the board, and that person's own device on a
 * copy of the vault, which edits while it is offline and syncs later. Nothing outside the core can
 * ask for the list yet (#4348), so the question goes to the core itself.
 */
import { join } from "@std/path";
import { eventually } from "#test-kit";
import { admittedDevice, coreDevice, rememberDevice, syncFolder, testDevice } from "#vault-devices";
import { CollaborationClient } from "@notorious/collaboration-server";
import { AppCore } from "@notorious/core";
import { Board } from "@notorious/model";
import type { BoardPoint, ChangedPage, CommandCall } from "@notorious/protocol";
import { type AppState, boardFolder, DocumentStore, MemoryAppState, newId } from "@notorious/vault";
import { BOARD_WORKER_URL } from "../../apps/desktop/plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../../apps/desktop/plugins/core.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";

/**
 * The device of the scenario's second person.
 */
const OTHER_DEVICE = testDevice("01JB8Q00000000000000000ANA", 9);

/**
 * How long a writer waits for a block somebody else holds, and how long between two tries.
 */
const HOLD_MS = 30_000;
const HOLD_PAUSE_MS = 250;

/**
 * Starts the app of the person `name` on a device of its own, whose files are in `root`.
 */
function startsApp(root: string, appState: AppState, name: string): Promise<AppCore> {
  return AppCore.start({
    appState,
    person: name,
    defaultLocation: root,
    journalFolder: join(root, "journal"),
    pluginDefaults: "public",
    pluginCommands: CORE_PLUGIN_PACKAGES,
    boardWorker: BOARD_WORKER_URL,
  }, () => newId());
}

/**
 * One scenario's point, and what others changed since it.
 */
export class SinceAPoint {
  readonly #place: HandsPlace;
  #point: BoardPoint | null = null;
  #page: ChangedPage | null = null;
  #offlineCopy: string | null = null;

  /**
   * Makes the hands of the scenario at `place`, with no point taken.
   */
  constructor(place: HandsPlace) {
    this.#place = place;
  }

  /**
   * The folder of Sam's vault, where the world makes it.
   */
  get #folder(): string {
    return join(this.#place.world.root, "Documents", "Scenario");
  }

  /**
   * The point the changes are asked for since.
   */
  get point(): BoardPoint {
    if (this.#point === null) {
      throw new ScenarioError("scenario.invalid", "The scenario has taken no point yet");
    }
    return this.#point;
  }

  /**
   * What was answered last.
   */
  get page(): ChangedPage {
    if (this.#page === null) {
      throw new ScenarioError("scenario.invalid", "Nobody has listed the changes yet");
    }
    return this.#page;
  }

  /**
   * Remembers the point the board is at now.
   */
  async takesPoint(): Promise<void> {
    this.#point = (await this.#asks(null)).point;
  }

  /**
   * Lists what others than Sam changed on `board` since the point.
   */
  async lists(board: string): Promise<void> {
    this.#page = await this.#asks(this.point, board);
  }

  #asks(point: BoardPoint | null, board: string = this.#place.world.board): Promise<ChangedPage> {
    const first = { until: null, from: 0, count: 200 };
    return this.#place.core().changedSince(board, point, first, { kind: "person", name: "Sam" });
  }

  /**
   * When the agent `name` last changed the board, as its whole history tells it.
   */
  async lastEditOf(name: string): Promise<number | undefined> {
    const core = this.#place.core();
    const replay = await core.replayOpen(this.#place.world.board);
    try {
      const { entries } = await core.replayTimeline(replay.session, 0, 1_000, null);
      return entries.findLast(({ author }) => author?.kind === "agent" && author.name === name)
        ?.time;
    } finally {
      await core.replayClose(replay.session);
    }
  }

  /**
   * Another person, `name`, runs `call` on Sam's board, waiting for a block somebody holds.
   */
  async otherRuns(name: string, call: CommandCall): Promise<void> {
    await runsAs(this.#place.core(), this.#place.world.board, name, call);
  }

  /**
   * The person `name` runs `call` on a device of their own that is offline: their app opens a copy
   * of the vault, and what it writes stays there until `syncs`. The copy is made once the vault's
   * files hold `block`.
   */
  async offlineRuns(name: string, call: CommandCall, block: string): Promise<void> {
    const board = this.#place.world.board;
    const folder = this.#folder;
    const owner = await coreDevice(this.#place.appState, folder);
    const storage = await admittedDevice(folder, owner, OTHER_DEVICE);
    await eventually(async () => {
      const files = await DocumentStore.open(storage, boardFolder(board), OTHER_DEVICE.replica);
      return Board.open(files.document).block(block) !== undefined;
    }, "the board's files holding the sticky");
    const root = join(this.#place.world.root, `${name}'s device`);
    const copy = join(root, "Vault");
    await syncFolder(folder, copy);
    const remembered = new MemoryAppState();
    await rememberDevice(remembered, copy, OTHER_DEVICE);
    const app = await startsApp(root, remembered, name);
    try {
      await app.runCommand("app.vault.open", { path: copy });
      await runsAs(app, board, name, call);
    } finally {
      await app.close();
    }
    this.#offlineCopy = copy;
  }

  /**
   * Brings what the offline device wrote into Sam's vault. Sam's app must be opened again to take
   * it in, since an open board never does (ADR-0304).
   */
  async syncs(): Promise<void> {
    if (this.#offlineCopy === null) {
      throw new ScenarioError("scenario.invalid", "No device was offline");
    }
    await syncFolder(this.#offlineCopy, this.#folder);
  }
}

/**
 * Runs `call` on `board` through `core`'s collaboration server as the person `name`, asking again
 * while somebody else holds the block. Throws `scenario.invalid` when it is refused for more.
 */
async function runsAs(
  core: AppCore,
  board: string,
  name: string,
  call: CommandCall,
): Promise<void> {
  const client = new CollaborationClient(await core.connectAgent(board));
  try {
    await client.hello({ kind: "person", name });
    await client.subscribe(board);
    const said = await eventually(
      async () => {
        const reply = await client.run(board, [call]);
        return reply.type === "refused" && reply.code === "locked" ? null : reply;
      },
      "the block being free",
      HOLD_MS,
      HOLD_PAUSE_MS,
    );
    if (said.type !== "done") {
      throw new ScenarioError("scenario.invalid", `${name} was refused: ${JSON.stringify(said)}`);
    }
  } finally {
    client.close();
  }
}
