/**
 * @module
 * The world of one scenario (#4159): the real core, composed as the app composes it, on a real
 * vault in a temporary folder of its own, with the app's window over it in a `@window` run. The steps speak to it in the few verbs
 * here, each the path a person's window or an agent's endpoint takes. Nothing is shared between
 * scenarios: each starts its own world and closes it.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../../apps/desktop/plugins/modelJoin.ts";
import { encodeBase64 } from "@std/encoding/base64";
import { join } from "@std/path";
import { eventually, present, removeWithRetry } from "#test-kit";
import { toolName } from "@notorious/commands";
import { agentRunners, AppCore, composeWorkerEntries, startAgentEndpoint } from "@notorious/core";
import type { McpEndpoint } from "@notorious/mcp-gateway";
import type { CommandCall } from "@notorious/protocol";
import { type AppState, KvAppState, newId } from "@notorious/vault";
import { BOARD_WORKER_URL } from "../../apps/desktop/plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../../apps/desktop/plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../../apps/desktop/workers/workerUrls.ts";
import {
  AGENT_KEYS,
  type AgentAnswer,
  type AgentKind,
  scenarioAccess,
  ScenarioAgent,
} from "./agent.ts";
import type { BoardMoment } from "./boardContents.ts";
import { DevPageRun } from "./devPage.ts";
import { ScenarioError } from "./gherkin.ts";
import { HistoryBenchmark } from "./historyBenchmark.ts";
import { CorePerson, type Person } from "./person.ts";
import { PersonsPage } from "./personsPage.ts";
import type { RunKind, Theme } from "./select.ts";
import { SlowProvider } from "./slowProvider.ts";
import { PagePerson } from "./window.ts";

/**
 * The repository's root, where the page is built from.
 */
const ROOT = join(import.meta.dirname ?? ".", "..", "..");

// The board-reading workers start from the app's entries, as the app's core starts them.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * How long a step waits for a block somebody else holds, and how long between two asks, in
 * milliseconds. Whoever wrote last holds it for a few seconds.
 */
const HOLD_MS = 30_000;
const HOLD_PAUSE_MS = 250;

/**
 * The worker a scenario can stop.
 */
export type StoppedWorker = "vault" | "board";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The world as it is before any step: a folder, the app's state and nothing else.
 */
interface Ground {
  readonly root: string;
  readonly journalFolder: string;
  readonly appState: AppState;
  readonly provider: SlowProvider;
}

/**
 * The core on `ground`'s folders, as the app composes it: the plugin packages' commands and the
 * app's board worker. No held back feature is opened.
 */
function startCore(ground: Ground): Promise<AppCore> {
  return AppCore.start({
    appState: ground.appState,
    person: "Sam",
    defaultLocation: join(ground.root, "Documents"),
    journalFolder: ground.journalFolder,
    pluginCommands: CORE_PLUGIN_PACKAGES,
    boardWorker: BOARD_WORKER_URL,
    models: ground.provider,
  }, () => newId());
}

/**
 * The agent endpoint over `core`, as the app's core starts its own, on a free port of this
 * computer, letting in the scenario's keys. `onlyBoard` answers the limited agent's one board.
 */
function endpointOf(core: AppCore, onlyBoard: () => string | null): McpEndpoint {
  return startAgentEndpoint({
    registry: core.commands,
    ...agentRunners(core),
    access: scenarioAccess(onlyBoard),
    port: 0,
  });
}

/**
 * A board of the scenario, and the project it is in.
 */
export interface MadeBoard {
  readonly board: string;
  readonly project: string;
}

/**
 * What a step exported: the board, the format, and the text of each file by its name.
 */
export interface Exported {
  readonly board: string;
  readonly format: string;
  readonly files: ReadonlyMap<string, string>;
}

/**
 * One scenario's core, vault and agent.
 */
export class World {
  /**
   * The development page, for a scenario about working on the app itself.
   */
  readonly dev: DevPageRun = new DevPageRun();
  readonly #ground: Ground;
  #core: AppCore;
  #endpoint: McpEndpoint;
  #board: string | null = null;
  readonly #boards = new Map<string, MadeBoard>();
  #onlyBoard: string | null = null;
  readonly #told: string[] = [];
  readonly #exports: Exported[] = [];
  #agent: ScenarioAgent | null = null;
  #answer: AgentAnswer | null = null;
  #kept: BoardMoment | null = null;
  #nextId = 1;
  #boardName: string | null = null;
  #window: PagePerson | null = null;
  #page: PersonsPage | null = null;
  #hasQuit = false;
  readonly #kind: RunKind;
  readonly #theme: Theme;
  readonly #atCore: Person;
  /**
   * The history benchmark, which needs nothing of the core.
   */
  readonly historyBenchmark = new HistoryBenchmark();

  private constructor(ground: Ground, core: AppCore, kind: RunKind, theme: Theme) {
    this.#ground = ground;
    this.#core = core;
    this.#kind = kind;
    this.#theme = theme;
    this.#endpoint = this.#endpointNow();
    this.#atCore = new CorePerson(
      () => ({ core: this.#core, board: this.board }),
      () => this.page.bridge,
      () => this.newBlockId(),
    );
  }

  /**
   * The endpoint over the core running now.
   */
  #endpointNow(): McpEndpoint {
    return endpointOf(this.#core, () => this.#onlyBoard);
  }

  /**
   * The person of the scenario: at the window in a `@window` run, which opens once there is a
   * vault to open, and at the core in any other.
   */
  get person(): Person {
    if (this.#kind === "core") return this.#atCore;
    if (this.#window === null) {
      throw new ScenarioError("scenario.invalid", "The scenario has no vault for a window yet");
    }
    return this.#window;
  }

  /**
   * A world with a running core on a new temporary folder. The folder is removed if the core
   * does not start.
   */
  static async start(kind: RunKind = "core", theme: Theme = "light"): Promise<World> {
    const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-scenario-" }));
    const appData = join(root, "app data");
    const appState = await KvAppState.open(appData);
    const journalFolder = join(appData, "journal");
    const ground = { root, journalFolder, appState, provider: new SlowProvider() };
    try {
      return new World(ground, await startCore(ground), kind, theme);
    } catch (error) {
      appState.close();
      await removeWithRetry(root);
      throw error;
    }
  }

  /**
   * The model provider of the scenario, out of reach until a step turns it on.
   */
  get provider(): SlowProvider {
    return this.#ground.provider;
  }

  /**
   * The page of the person with no browser, opened when it is first asked for.
   */
  get page(): PersonsPage {
    const storage = join(this.#ground.root, "web view", "session storage");
    return this.#page ??= new PersonsPage(this.#core, storage);
  }

  /**
   * The folder everything this world writes is under.
   */
  get root(): string {
    return this.#ground.root;
  }

  /**
   * Makes a vault with nothing in it, open as the app has it: what a scenario that is about no
   * board starts from.
   */
  async makeVault(): Promise<void> {
    await this.#core.createVault("Scenario", join(this.#ground.root, "Documents"));
    await this.#opensWindow();
  }

  /**
   * Makes a vault, a project and the board `name` in it: the board the scenario is about.
   */
  async makeBoard(name: string): Promise<void> {
    await this.#core.createVault("Scenario", join(this.#ground.root, "Documents"));
    this.#board = (await this.makeBoardBeside(name)).board;
    this.#boardName = name;
    await this.#opensWindow();
  }

  /**
   * Makes the board `name` in the open vault, in a project of its own, and leaves the scenario
   * about the board it was about.
   */
  async makeBoardBeside(name: string): Promise<MadeBoard> {
    const project = present(
      (await this.#core.createProject(`Project of ${name}`, null, null)).created,
      "the project",
    );
    const board = present((await this.#core.createBoard(name, project, null)).board, "the board");
    const made = { board, project };
    this.#boards.set(name, made);
    return made;
  }

  /**
   * The board a step calls `name`. A step that names one no step made is written wrong.
   */
  boardNamed(name: string): MadeBoard {
    const made = this.#boards.get(name);
    if (made === undefined) {
      throw new ScenarioError("scenario.invalid", `The scenario has no board "${name}"`);
    }
    return made;
  }

  /**
   * Opens the app's window in a `@window` run, as the person starting the app does: on the board,
   * or at Home when the scenario has none.
   */
  async #opensWindow(): Promise<void> {
    if (this.#kind !== "window") return;
    this.#window = await PagePerson.open({
      root: ROOT,
      core: this.#core,
      board: this.#boardName,
      theme: this.#theme,
    });
  }

  /**
   * Closes the window, if one is open.
   */
  async #closesWindow(): Promise<void> {
    const open = this.#window;
    this.#window = null;
    await open?.close();
  }

  /**
   * Keeps what shows why a `@window` run failed at the step `said`: the trace, a picture of the
   * page and the scenario's words, in `folder`, which it answers. A run with no window open
   * keeps nothing and answers null.
   */
  async keepsEvidence(folder: string, said: string): Promise<string | null> {
    await this.#window?.keeps(folder, said);
    const kept = await this.dev.keeps(folder, said);
    return this.#window !== null || kept ? folder : null;
  }

  /**
   * The board the scenario is about. A step that needs it before one is made is written wrong.
   */
  get board(): string {
    if (this.#board === null) {
      throw new ScenarioError("scenario.invalid", "The scenario has no board yet");
    }
    return this.#board;
  }

  /**
   * Runs `commands` on the board as one change of Sam's, for a Given that sets the stage, and answers
   * once a window opening the board is given it. A block somebody else holds is asked for again until
   * it is free. Throws `scenario.invalid` when the board refuses.
   */
  async sets(commands: readonly CommandCall[]): Promise<void> {
    const ran = await eventually(
      async () => {
        const answer = await this.#core.run(this.board, commands, null);
        return answer.ok || answer.code !== "locked" ? answer : null;
      },
      "the blocks being free",
      HOLD_MS,
      HOLD_PAUSE_MS,
    );
    if (!ran.ok) {
      throw new ScenarioError("scenario.invalid", `The board refused the stage: ${ran.message}`);
    }
    await eventually(
      async () => (await this.boardNow()).seq >= (ran.seq ?? 0),
      "the board hearing the change",
    );
  }

  /**
   * Stores the picture `bytes` in the open vault, as a picture dropped on a board is stored.
   */
  storesPicture(bytes: Uint8Array): ReturnType<AppCore["storeImage"]> {
    return this.#core.storeImage(encodeBase64(bytes));
  }

  /**
   * The board as a window is given it when it opens it now.
   */
  boardNow(): ReturnType<AppCore["openBoard"]> {
    return this.#core.openBoard(this.board);
  }

  /**
   * Whether the vault has the picture `asset`.
   */
  async hasPicture(asset: string): Promise<boolean> {
    return (await this.#core.readImage(asset)).data.length > 0;
  }

  /**
   * Keeps what the board holds now, for a step that compares it with a later moment.
   */
  async keepsBoard(): Promise<void> {
    this.#kept = await this.boardNow();
  }

  /**
   * What the board held when a step last kept it. A step that asks before that is written wrong.
   */
  get keptBoard(): BoardMoment {
    if (this.#kept === null) {
      throw new ScenarioError("scenario.invalid", "No step kept what the board held");
    }
    return this.#kept;
  }

  /**
   * An id no other block of this world has.
   */
  newBlockId(): string {
    return `scenario${this.#nextId++}`;
  }

  /**
   * Connects the agent `name` to the core's endpoint, able to do what `kind` may.
   */
  async connectAgent(name: string, kind: AgentKind): Promise<void> {
    this.#agent = await ScenarioAgent.connect(this.#endpoint.url, AGENT_KEYS[kind], name);
  }

  /**
   * Connects the agent `name`, able to use the board whose id is `board` and no other.
   */
  async connectAgentTo(name: string, board: string): Promise<void> {
    this.#onlyBoard = board;
    await this.connectAgent(name, "limited");
  }

  /**
   * Calls the tool of `command` on the board as the agent, and keeps the answer for the steps
   * that follow.
   */
  async agentCalls(command: string, input: Record<string, unknown>): Promise<AgentAnswer> {
    return await this.agentAsks(toolName(command), { ...input, board: this.board });
  }

  /**
   * Calls the tool `tool` with `input` as it stands, and keeps the answer.
   */
  async agentAsks(tool: string, input: Record<string, unknown>): Promise<AgentAnswer> {
    if (this.#agent === null) {
      throw new ScenarioError("scenario.invalid", "The scenario has no agent yet");
    }
    this.#answer = await this.#agent.calls(tool, input);
    this.#told.push(this.#answer.text);
    return this.#answer;
  }

  /**
   * Every answer the scenario's agents were given, in order.
   */
  get agentTold(): readonly string[] {
    return this.#told;
  }

  /**
   * Keeps what a step exported, for the steps that follow.
   */
  keepsExport(exported: Exported): void {
    this.#exports.push(exported);
  }

  /**
   * What the scenario exported, in order. A step that asks before anything was exported fails,
   * and says how the agent was last answered.
   */
  get exports(): readonly Exported[] {
    if (this.#exports.length === 0) {
      const said = this.#answer === null ? "" : `. The agent was told ${this.#answer.text}`;
      throw new ScenarioError("scenario.step.failed", `Nothing was exported${said.slice(0, 500)}`);
    }
    return this.#exports;
  }

  /**
   * A new empty folder, as a person picks one to export into.
   */
  async newFolder(): Promise<string> {
    return await Deno.makeTempDir({ dir: this.#ground.root, prefix: "export-" });
  }

  /**
   * How many blocks of the board the agent's find answers for `query`. The search index reads a
   * change a moment after it lands, so a step asks again until it holds.
   */
  async agentFinds(query: string): Promise<number> {
    const answer = await this.agentCalls("board.find", { query });
    if (answer.refused) {
      throw new ScenarioError("scenario.invalid", `The agent's find was refused: ${answer.text}`);
    }
    const said = Reflect.get(JSON.parse(answer.text), "structuredContent");
    const total = isRecord(said) ? said["total"] : undefined;
    if (typeof total !== "number") {
      throw new ScenarioError("scenario.invalid", `The agent's find gave no total: ${answer.text}`);
    }
    return total;
  }

  /**
   * What the agent was answered last.
   */
  get agentAnswer(): AgentAnswer {
    if (this.#answer === null) {
      throw new ScenarioError("scenario.invalid", "The agent has called nothing yet");
    }
    return this.#answer;
  }

  /**
   * Stops `worker` at once, as its crash would, and answers once it runs again and the board is
   * open, as a window would have opened it again.
   *
   * The board is loaded from the vault again whichever worker stopped. The board worker outlives
   * the vault worker and still has every note in memory, so without that a person would be shown
   * a note the vault had lost.
   */
  async stopWorker(worker: StoppedWorker): Promise<void> {
    if (worker === "vault") await this.#core.restartVaultWorker();
    await this.#core.crashBoardWorkerOf(this.board);
    if (this.#core.isBoardUnavailable(this.board)) await this.#core.reopenBoard(this.board);
  }

  /**
   * Closes the window and the core and starts new ones on the same folders, which opens the vault it had open
   * last and reads the board from its files alone. The agent's connection ends with the core.
   */
  async restartCore(): Promise<void> {
    await this.#closesWindow();
    this.#closesPage();
    await this.#endpoint.close();
    await this.#core.close();
    this.#agent = null;
    this.#core = await startCore(this.#ground);
    this.#endpoint = this.#endpointNow();
    if (!(await this.#core.reopenLast())) {
      throw new ScenarioError("scenario.invalid", "The vault did not open again");
    }
    await this.#opensWindow();
  }

  /**
   * Closes the page of the person with no browser, if it is open.
   */
  #closesPage(): void {
    this.#page?.close();
    this.#page = null;
  }

  /**
   * Quits the app as a person does: the window, the endpoint and the core close, and every file
   * they wrote stays. Nothing of the app runs after it, and quitting again does nothing.
   */
  async quits(): Promise<void> {
    if (this.#hasQuit) return;
    this.#hasQuit = true;
    try {
      await this.dev.close();
    } finally {
      await this.#closeAppAndCore();
    }
  }

  /**
   * Closes the window, and the core also when the window does not close.
   */
  async #closeAppAndCore(): Promise<void> {
    try {
      await this.#closesWindow();
      this.#closesPage();
    } finally {
      await this.#closeCore();
    }
  }

  /**
   * Quits the app, unless a step did, and removes the folder, which goes even when it does not quit.
   */
  async close(): Promise<void> {
    try {
      await this.quits();
    } finally {
      await removeWithRetry(this.#ground.root);
    }
  }

  /**
   * Closes the endpoint and the core, and the app's state even when they do not close.
   */
  async #closeCore(): Promise<void> {
    try {
      await this.#endpoint.close();
      await this.#core.close();
    } finally {
      this.#ground.appState.close();
    }
  }
}
