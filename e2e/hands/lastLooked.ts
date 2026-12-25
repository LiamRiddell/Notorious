/**
 * @module
 * The hands of a scenario about where Sam last looked at a board (#4330, ADR-0719). Sam's page is
 * the app's own part for it, `LookKeeper`, sending through the app's own page bridge. Only the
 * window it listens to and the clock are the scenario's, so ten minutes pass at once. No screen
 * shows the list yet (#4333), so what changed is asked of the core, from where the last sign said
 * the list starts.
 *
 * ```mermaid
 * flowchart LR
 *   STEP["a step"] -->|"a pointer move, a close"| KEEPER["LookKeeper"]
 *   KEEPER -->|"app.history.look"| BRIDGE["the page's bridge"] --> CORE["the core"]
 *   CORE -->|"where the list starts"| STEP
 *   CORE -->|"the mark"| STATE["the app's state"]
 * ```
 */
import { type BoardPoint, type ChangedPage, LOOK_SINCE } from "@notorious/protocol";
import { read } from "@notorious/validation";
import { lookKey } from "../../packages/core/src/lastLooked.ts";
import { LookKeeper } from "../../packages/plugin-history/src/lookKeeper.ts";
import type { AgentAnswer } from "../runner/agent.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { CoreChange, HandsPlace } from "../runner/hands.ts";

/**
 * Sam's page on one open board: the part, the window it listens to, and what it still waits for.
 */
interface OpenPage {
  readonly keeper: LookKeeper;
  readonly window: EventTarget;
  readonly sent: Promise<unknown>[];
}

/**
 * What an agent was answered when it tried the mark, and the mark before it did.
 */
interface Tried {
  readonly before: string | null;
  readonly answers: readonly AgentAnswer[];
}

/**
 * Sam at a board's page, away from it, and what waits there.
 */
export class LastLooked {
  readonly #place: HandsPlace;
  readonly #clock: NonNullable<CoreChange["lookClock"]>;
  #now = Date.now();
  #open: OpenPage | null = null;
  #since: BoardPoint | null = null;
  #tried: Tried | null = null;

  /**
   * Makes the hands of the scenario at `place`, with no board open.
   */
  constructor(place: HandsPlace) {
    this.#place = place;
    this.#clock = { wall: () => this.#now, steady: () => this.#now };
  }

  /**
   * Starts the core on the scenario's clock and makes the board `name`, which Sam has not opened.
   */
  async makesBoard(name: string): Promise<void> {
    await this.#place.coreStartsWith({ lookClock: this.#clock });
    await this.#place.world.makeBoard(name);
  }

  /**
   * Makes the board `name` beside no other, with the app's window at Home.
   */
  async makesUnopenedBoard(name: string): Promise<void> {
    const { world } = this.#place;
    await world.makeVault();
    this.#place.isAbout((await world.makeBoardBeside(name)).board, name);
  }

  /**
   * Sam opens the scenario's board from Home in the app's window.
   */
  async opensInWindow(name: string): Promise<void> {
    this.#place.isAbout(this.#place.world.boardNamed(name).board, name);
    await this.#place.opensWindow();
  }

  /**
   * Lets `ms` go by on the page and in the core.
   */
  passes(ms: number): void {
    this.#now += ms;
  }

  /**
   * Sam opens the board, and it is drawn.
   */
  async opens(): Promise<void> {
    const { world } = this.#place;
    const window = new EventTarget();
    const sent: Promise<unknown>[] = [];
    const { bridge } = world.page;
    const { board } = world;
    const keeper = new LookKeeper({
      board: () => board,
      request: (command, input, answer) => {
        const asked = bridge.command(command, input, answer);
        sent.push(asked.then((told) => this.#hears(read(LOOK_SINCE, told))));
        return asked;
      },
    }, { window, now: () => this.#now, isOn: () => true });
    this.#open = { keeper, window, sent };
    await world.boardNow();
    keeper.loaded();
    await this.#settles();
  }

  /**
   * Sam moves the pointer over the open board.
   */
  async movesPointer(): Promise<void> {
    this.#page().window.dispatchEvent(new Event("pointermove"));
    await this.#settles();
  }

  /**
   * Sam closes the board.
   */
  async closes(): Promise<void> {
    this.#page().keeper.close();
    await this.#settles();
    this.#open = null;
  }

  /**
   * The app ends at once and starts again. A killed app says no goodbye: the page sends no sign that
   * the board was left, and what the core writes to the mark on its way out is put back to what was
   * on the device when it was killed. `core/tests/lastLooked.test.ts` kills a real process.
   */
  async isKilled(): Promise<void> {
    const kept = await this.mark();
    this.#open = null;
    await this.#place.world.restartCore();
    await this.#place.appState.setSetting(await this.#key(), kept);
  }

  /**
   * What others changed since Sam last looked, or null when nothing is listed.
   */
  async listed(): Promise<ChangedPage | null> {
    if (this.#since === null) return null;
    const first = { until: null, from: 0, count: 200 };
    const sam = { kind: "person", name: "Sam" } as const;
    return await this.#place.core()
      .changedSince(this.#place.world.board, this.#since, first, sam);
  }

  /**
   * Sam clears the list as it was read.
   */
  async clears(): Promise<void> {
    const page = await this.listed();
    if (page === null) throw new ScenarioError("scenario.invalid", "There is no list to clear");
    const input = { board: this.#place.world.board, point: page.point };
    this.#hears(
      await this.#place.world.page.bridge.command("app.history.look.clear", input, LOOK_SINCE),
    );
  }

  /**
   * The board's mark as the device keeps it, or null for none.
   */
  async mark(): Promise<string | null> {
    const kept = await this.#place.appState.getSetting(await this.#key());
    return typeof kept === "string" ? kept : null;
  }

  /**
   * Puts `text` where the board's mark is. Throws `scenario.invalid` when there is no mark there, so
   * a mark kept elsewhere is never taken for a damaged one.
   */
  async damagesMark(text: string): Promise<void> {
    if (await this.mark() === null) {
      throw new ScenarioError("scenario.invalid", "The device keeps no mark to damage");
    }
    await this.#place.appState.setSetting(await this.#key(), text);
  }

  /**
   * The agent makes each of `calls`, a tool's name with its input.
   */
  async agentTries(calls: Readonly<Record<string, Record<string, unknown>>>): Promise<void> {
    const before = await this.mark();
    const answers: AgentAnswer[] = [];
    for (const [tool, input] of Object.entries(calls)) {
      answers.push(await this.#place.world.agentAsks(tool, input));
    }
    this.#tried = { before, answers };
  }

  /**
   * How the agent's tries went.
   */
  get tried(): Tried {
    if (this.#tried === null) throw new ScenarioError("scenario.invalid", "No agent tried it");
    return this.#tried;
  }

  async #key(): Promise<string> {
    const vault = (await this.#place.core().snapshot()).vault;
    if (vault === null) throw new ScenarioError("scenario.invalid", "No vault is open");
    return lookKey(vault.id, this.#place.world.board);
  }

  #hears(told: { readonly since: BoardPoint | null }): void {
    this.#since = told.since;
  }

  #page(): OpenPage {
    if (this.#open === null) throw new ScenarioError("scenario.invalid", "Sam has no board open");
    return this.#open;
  }

  /**
   * Waits for what the page sent. A sign the core refused fails the step.
   */
  async #settles(): Promise<void> {
    await Promise.all(this.#page().sent.splice(0));
  }
}
