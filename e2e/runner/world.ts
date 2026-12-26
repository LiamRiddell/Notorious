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
import {
  type CoreChange,
  coreChangeOf,
  type Evidence,
  type HandsKind,
  type HandsPlace,
  keepsEach,
  refusesOutside,
  ScenarioHands,
} from "./hands.ts";
import { HistoryBenchmark } from "./historyBenchmark.ts";
import { CorePerson, needsWindow, type Person } from "./person.ts";
import { PersonsPage } from "./personsPage.ts";
import type { RunKind, ScenarioRun, Theme } from "./select.ts";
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
 * What a run asks of its world: a window or none, the window's theme, and whether the features held
 * back from release are open.
 */
export type WorldAsked = Pick<ScenarioRun, "kind" | "theme" | "opensHeld">;

/**
 * What a scenario with no tag asks: no window, and nothing held back opened.
 */
const PLAIN: WorldAsked = { kind: "core", theme: "light", opensHeld: false };

/**
 * The world as it is before any step: a folder, the app's state, and whether every core started on
 * it opens the held back features.
 */
interface Ground {
  readonly root: string;
  readonly journalFolder: string;
  readonly appState: AppState;
  readonly opensHeld: boolean;
}

/**
 * The core on `ground`'s folders, as the app composes it: the plugin packages' commands and the
 * app's board worker, with `change` beside it and the plugins on that the app has on for a new
 * person. The developer switch opens what is held back (ADR-0421) only on a ground that asks for
 * it, and an unreleased plugin stays off even then until somebody turns it on.
 */
function startCore(ground: Ground, change: CoreChange = {}): Promise<AppCore> {
  return AppCore.start({
    // The world's own come last, so no feature replaces them.
    ...change,
    appState: ground.appState,
    person: "Sam",
    defaultLocation: join(ground.root, "Documents"),
    journalFolder: ground.journalFolder,
    pluginDefaults: "public",
    unreleasedPlugins: ground.opensHeld,
    pluginCommands: CORE_PLUGIN_PACKAGES,
    boardWorker: BOARD_WORKER_URL,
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
 * The window that was `opening`, once it is open, or null when it did not open. Why it did not was
 * told to whoever asked for it, and it closed what it had started.
 */
async function openedOf(opening: Promise<PagePerson> | null): Promise<PagePerson | null> {
  const [outcome] = await Promise.allSettled([opening]);
  return outcome.status === "fulfilled" ? outcome.value : null;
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
  #coreChange: CoreChange = {};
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
  /**
   * Every window from the moment it starts to open, so one a failed step left opening is kept and
   * closed like the rest, and which of them is the person's.
   */
  #windows: Promise<PagePerson>[] = [];
  #persons: Promise<PagePerson> | null = null;
  readonly #scripts: string[] = [];
  #page: PersonsPage | null = null;
  #hasQuit = false;
  readonly #kind: RunKind;
  readonly #theme: Theme;
  readonly #atCore: Person;
  readonly #hands: ScenarioHands;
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
    this.#hands = new ScenarioHands(this.#handsPlace());
  }

  /**
   * The scenario's one `kind`, a class of hands a feature brings (`e2e/runner/hands.ts`): made when
   * a step first asks for it, the same one until the scenario ends, and closed with it.
   */
  hands<Made extends object>(kind: HandsKind<Made>): Made {
    return this.#hands.of(kind);
  }

  /**
   * What hands reach of this world.
   */
  #handsPlace(): Omit<HandsPlace, "closes" | "keeps"> {
    return {
      world: this,
      appState: this.#ground.appState,
      kind: this.#kind,
      theme: this.#theme,
      core: () => this.#core,
      coreStartsWith: (options) => this.#coreStartsWith(options),
      window: () => this.#atWindow("This step"),
      windowOpensWith: (script) => this.#windowOpensWith(script),
      opensWindow: () => this.#opensWindowAgain(),
      opensAnotherWindow: () => this.#opensAnotherWindow(),
      isAbout: (board, name) => {
        this.#board = board;
        this.#boardName = name;
      },
    };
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
    return this.#kind === "core" ? this.#atCore : this.#atWindow("This step");
  }

  /**
   * The window the person is at. Throws `scenario.step.needs-window`, saying `what`, in a run that
   * has none, and `scenario.invalid` before there is something to open it on.
   */
  #atWindow(what: string): PagePerson {
    if (this.#kind === "core") throw needsWindow(what);
    if (this.#window === null) {
      throw new ScenarioError("scenario.invalid", "The scenario has no vault for a window yet");
    }
    return this.#window;
  }

  /**
   * The world `asked` for, with a running core on a new temporary folder. The folder is removed if
   * the core does not start.
   */
  static async start(asked: WorldAsked = PLAIN): Promise<World> {
    const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-scenario-" }));
    const appData = join(root, "app data");
    const appState = await KvAppState.open(appData);
    const journalFolder = join(appData, "journal");
    const ground = { root, journalFolder, appState, opensHeld: asked.opensHeld };
    try {
      return new World(ground, await startCore(ground), asked.kind, asked.theme);
    } catch (error) {
      appState.close();
      await removeWithRetry(root);
      throw error;
    }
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
    this.#persons = this.#newWindow();
    this.#window = await this.#persons;
  }

  /**
   * One more window of the app, which the world knows of from now on. None starts to open once the
   * app was quit, since nothing would close it.
   */
  #newWindow(): Promise<PagePerson> {
    this.#refusesAfterQuit();
    const opening = this.#opensPage();
    this.#windows.push(opening);
    return opening;
  }

  /**
   * Opens a window over the core running now, on what there is to open.
   */
  async #opensPage(): Promise<PagePerson> {
    return await PagePerson.open({
      root: ROOT,
      core: this.#core,
      hasVault: await this.#hasVault(),
      board: this.#boardName,
      theme: this.#theme,
      scripts: this.#scripts,
    });
  }

  /**
   * Whether the app has had a vault open, which it opens again when it starts.
   */
  async #hasVault(): Promise<boolean> {
    return typeof await this.#ground.appState.getSetting("vault.last") === "string";
  }

  /**
   * Opens the app's window for a feature's hands, and closes the one that is open first.
   */
  async #opensWindowAgain(): Promise<void> {
    if (this.#kind === "core") throw needsWindow("Opening the app");
    this.#refusesAfterQuit();
    await this.#closesWindow();
    await this.#opensWindow();
  }

  /**
   * Opens a window beside the person's, on the same core and board.
   */
  async #opensAnotherWindow(): Promise<PagePerson> {
    this.#atWindow("Opening another window");
    return await this.#newWindow();
  }

  /**
   * Runs `script` before the app's own in every window from here on, one that is open included.
   */
  async #windowOpensWith(script: string): Promise<void> {
    if (this.#kind === "core") throw needsWindow("This step");
    this.#scripts.push(script);
    if (this.#window !== null) await this.#opensWindowAgain();
  }

  /**
   * Closes every window, the last opened first, each also when another did not close. One that is
   * still opening is closed once it is open.
   */
  async #closesWindow(): Promise<void> {
    const open = new AsyncDisposableStack();
    for (const each of this.#windows) open.defer(async () => (await openedOf(each))?.close());
    this.#window = null;
    this.#persons = null;
    this.#windows = [];
    await open.disposeAsync();
  }

  /**
   * Keeps what shows why a `@window` run failed at the step `said`, in `folder`, which it answers:
   * the trace, a picture of the page and the scenario's words, and beside them what each other
   * window and each feature's hands keep. A window still opening is kept once it is open. A run with
   * none of these keeps nothing and answers null.
   */
  async keepsEvidence(folder: string, said: string): Promise<string | null> {
    const others = this.#windows.filter((each) => each !== this.#persons);
    const beside: Evidence[] = [
      ...others.map((other) => ({
        name: "another window",
        keep: async (into: string, words: string) => await (await other).keeps(into, words),
      })),
      ...this.#hands.evidence,
    ];
    const persons = await openedOf(this.#persons);
    try {
      await persons?.keeps(folder, said);
    } finally {
      await keepsEach(beside, folder, said);
    }
    // The development page takes the place of the app's window in a scenario about it.
    const dev = await this.dev.keeps(folder, said);
    return persons !== null || beside.length > 0 || dev ? folder : null;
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
   * How many stickies of the board the agent's find answers for `query`. It counts the matches, which
   * are read from the board, and never the total, which the search index gives even for a board that
   * holds nothing. The index reads a change a moment after it lands, so a step asks again until it
   * holds.
   */
  async agentFinds(query: string): Promise<number> {
    const answer = await this.agentCalls("board.find", { query });
    if (answer.refused) {
      throw new ScenarioError("scenario.invalid", `The agent's find was refused: ${answer.text}`);
    }
    const said = Reflect.get(JSON.parse(answer.text), "structuredContent");
    const matches = isRecord(said) ? said["matches"] : undefined;
    if (!Array.isArray(matches)) {
      throw new ScenarioError(
        "scenario.invalid",
        `The agent's find gave no matches: ${answer.text}`,
      );
    }
    return matches.filter((match) => isRecord(match) && match["kind"] === "sticky").length;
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
    await this.#startsCoreAgain();
    if (!(await this.#core.reopenLast())) {
      throw new ScenarioError("scenario.invalid", "The vault did not open again");
    }
    await this.#opensWindow();
  }

  /**
   * Closes everything that runs and starts a new core on the same folders, with what the feature's
   * hands start it with. No vault and no window is open after it.
   */
  async #startsCoreAgain(): Promise<void> {
    this.#refusesAfterQuit();
    await this.#closesWindow();
    this.#closesPage();
    await this.#endpoint.close();
    await this.#core.close();
    this.#agent = null;
    this.#core = await startCore(this.#ground, this.#coreChange);
    this.#endpoint = this.#endpointNow();
  }

  /**
   * Starts the core again with `options` beside what it has, and opens again what was open.
   */
  async #coreStartsWith(options: CoreChange): Promise<void> {
    this.#refusesAfterQuit();
    // Taken once, so what is started is what was looked at.
    const more = { ...options };
    await refusesOutside(this.#ground.root, more);
    const change = coreChangeOf(this.#coreChange, more);
    if (Object.keys(change).length === Object.keys(this.#coreChange).length) return;
    this.#coreChange = change;
    if (await this.#hasVault()) return await this.restartCore();
    const hadWindow = this.#window !== null;
    await this.#startsCoreAgain();
    if (hadWindow) await this.#opensWindow();
  }

  /**
   * Throws `scenario.invalid` once a step quit the app: nothing of it runs after that.
   */
  #refusesAfterQuit(): void {
    if (this.#hasQuit) throw new ScenarioError("scenario.invalid", "The app was quit by a step");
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
   * Closes what the feature's hands opened, quits the app, unless a step did, and removes the folder,
   * in that order. Each is done even when the one before it failed.
   */
  async close(): Promise<void> {
    const ending = new AsyncDisposableStack();
    // The last one given is done first.
    ending.defer(() => removeWithRetry(this.#ground.root));
    ending.defer(() => this.quits());
    ending.defer(() => this.#hands.close());
    await ending.disposeAsync();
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
