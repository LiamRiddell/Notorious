/**
 * @module
 * The person of a scenario (#4159): what Sam does and sees, in the few verbs the steps use. A
 * scenario with no window has the person here, who sends the commands a window sends to the core
 * and reads what a window is given. A scenario tagged `@window` has the one in `window.ts`, who
 * uses the pointer and the keyboard on the app's page. The steps never know which they have.
 */
import type { Bridge } from "@notorious/app/coreClient";
import type { AppCore } from "@notorious/core";
import { PROVIDER_TEST } from "@notorious/protocol/providers";
import { join } from "@std/path";
import type { MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { ScenarioError } from "./gherkin.ts";

/**
 * The ways a person opens a sticky to write on it.
 */
export const OPENING_WAYS = ["Enter", "F2", "a double press"] as const;

/**
 * One way of opening a sticky.
 */
export type OpeningWay = typeof OPENING_WAYS[number];

/**
 * What the Export dialog can take away, and the format it writes.
 */
export type ExportChoice =
  & ({ readonly board: string } | { readonly project: string })
  & { readonly format: string };

/**
 * What a person does and sees in the app.
 */
export interface Person {
  /**
   * Adds a sticky that reads `text`.
   */
  addsSticky(text: string): Promise<void>;
  /**
   * Adds `blocks` to the board whose id is `board`.
   */
  addsBlocks(board: string, blocks: readonly Record<string, unknown>[]): Promise<void>;
  /**
   * Exports `choice` into `folder`, which is there and empty, and answers the text of each file
   * written, by its name.
   */
  exports(choice: ExportChoice, folder: string): Promise<Map<string, string>>;
  /**
   * The words of each sticky on the board, as the person has them now.
   */
  stickies(): Promise<string[]>;
  /**
   * Opens the sticky that reads `text` for writing, by `way`.
   */
  opensSticky(text: string, way: OpeningWay): Promise<void>;
  /**
   * Types `text` into what is open, and leaves it.
   */
  types(text: string): Promise<void>;
  /**
   * Opens Settings on its page called `section`.
   */
  opensSettings(section: string): Promise<void>;
  /**
   * Presses the button called `name`.
   */
  presses(name: string): Promise<void>;
  /**
   * Types `key` for a model at `address` and presses Test, which asks the provider for its
   * models. Answers how many it has, once the provider has answered.
   */
  testsModel(address: string, key: string): Promise<number>;
  /**
   * Whether a dialog is open in front of everything else.
   */
  seesDialog(): Promise<boolean>;
  /**
   * The rows of the settings card, in pixels down from its top edge, that are not dimmed: as
   * bright as they were before the last press.
   */
  undimmedRows(): Promise<number[]>;
  /**
   * Takes back everything the agent called `agent` did on the board, as Undo on its turns in the
   * chat does.
   */
  undoesAgent(agent: string): Promise<void>;
  /**
   * The page in front of the person, for a step whose words only a window can keep: a menu of the
   * board, the clipboard, the History panel. It is used with the pointer and the keyboard, as every
   * other verb here uses it.
   */
  readonly page: MediaPage;
}

/**
 * Where the person without a window is: the core running now and the scenario's board.
 */
export interface PersonsPlace {
  readonly core: AppCore;
  readonly board: string;
}

/**
 * How many blocks a person's window sends in one run; a board takes no more at a time.
 */
const RUN_BLOCKS = 2_000;

/**
 * The failure of a step that is done with the pointer or the keyboard, asked of a run that has
 * no window.
 */
export function needsWindow(what: string): ScenarioError {
  return new ScenarioError(
    "scenario.step.needs-window",
    `${what} is done in the window. Tag the scenario @window.`,
  );
}

/**
 * The person of a scenario with no window. `place` is asked at each verb, since a scenario can
 * restart the core, and `newBlockId` gives an id no other block of the scenario has.
 */
export class CorePerson implements Person {
  readonly #place: () => PersonsPlace;
  readonly #page: () => Bridge;
  readonly #newBlockId: () => string;

  /**
   * Makes the person at `place`, whose page speaks to the core through `page`.
   */
  constructor(place: () => PersonsPlace, page: () => Bridge, newBlockId: () => string) {
    this.#place = place;
    this.#page = page;
    this.#newBlockId = newBlockId;
  }

  /**
   * Sends the command a window sends for a new sticky. Throws `scenario.step.failed` when the
   * core does not answer that it is done.
   */
  async addsSticky(text: string): Promise<void> {
    const block = { id: this.#newBlockId(), kind: "sticky", x: 0, y: 0, w: 200, h: 200, text };
    await this.addsBlocks(this.#place().board, [block]);
  }

  /**
   * Sends the commands a window sends for new blocks. Throws `scenario.step.failed` when the core
   * does not answer that they are done.
   */
  async addsBlocks(board: string, blocks: readonly Record<string, unknown>[]): Promise<void> {
    const { core } = this.#place();
    for (let at = 0; at < blocks.length; at += RUN_BLOCKS) {
      const commands = blocks.slice(at, at + RUN_BLOCKS)
        .map((block) => ({ command: "board.block.add", input: { block } }));
      const answer = await core.run(board, commands, null);
      if (!answer.ok) {
        const said = "The person was not told the blocks are added";
        throw new ScenarioError("scenario.step.failed", said);
      }
    }
  }

  /**
   * Sends the command the Export dialog sends, and reads what it wrote. A file is named by the
   * last part of its path. Throws `scenario.step.failed` when nothing was written.
   */
  async exports(choice: ExportChoice, folder: string): Promise<Map<string, string>> {
    const command = "board" in choice ? "app.board.export" : "app.project.export";
    const made = await this.#place().core.runCommand(command, { ...choice, folder });
    const written: unknown = Reflect.get(made, "written");
    if (!Array.isArray(written) || written.length === 0) {
      throw new ScenarioError("scenario.step.failed", "The person's export wrote no file");
    }
    const files = new Map<string, string>();
    for (const name of written.map(String)) {
      files.set(name.split("/").at(-1) ?? name, await Deno.readTextFile(join(folder, name)));
    }
    return files;
  }

  /**
   * The texts of the stickies in the board as a window is given it when it opens it.
   */
  async stickies(): Promise<string[]> {
    const { core, board } = this.#place();
    return (await core.openBoard(board)).blocks
      .filter((block) => block.kind === "sticky")
      .map((block) => Reflect.get(block, "text"))
      .filter((text) => typeof text === "string");
  }

  /**
   * Always throws `scenario.step.needs-window`: opening by a key or a press is the window's.
   */
  opensSticky(): Promise<void> {
    return Promise.reject(needsWindow("Opening a sticky"));
  }

  /**
   * Always throws `scenario.step.needs-window`: typing is the window's.
   */
  types(): Promise<void> {
    return Promise.reject(needsWindow("Typing"));
  }

  /**
   * Always throws `scenario.step.needs-window`: Settings is a page of the window.
   */
  opensSettings(): Promise<void> {
    return Promise.reject(needsWindow("Opening Settings"));
  }

  /**
   * Always throws `scenario.step.needs-window`: a button is the window's.
   */
  presses(): Promise<void> {
    return Promise.reject(needsWindow("Pressing a button"));
  }

  /**
   * Sends the command the Test button sends, from the page.
   */
  async testsModel(address: string, key: string): Promise<number> {
    const typed = { kind: "hosted", address, key };
    return (await this.#page().command("app.provider.try", typed, PROVIDER_TEST)).test.models;
  }

  /**
   * Always throws `scenario.step.needs-window`: a dialog is the window's.
   */
  seesDialog(): Promise<boolean> {
    return Promise.reject(needsWindow("Seeing a dialog"));
  }

  /**
   * Always throws `scenario.step.needs-window`: dimming is painted by the window.
   */
  undimmedRows(): Promise<number[]> {
    return Promise.reject(needsWindow("Seeing what is dimmed"));
  }

  /**
   * Runs the command the chat's Undo runs, for all the agent did. Throws `scenario.step.failed` when
   * it changed nothing, with the reason the core gave.
   */
  async undoesAgent(agent: string): Promise<void> {
    const { core, board } = this.#place();
    const input = { board, kind: "agent", name: agent, since: 0 };
    const answer = await core.runCommand("vault.board.writer.undo", input);
    if (Reflect.get(answer, "undone") !== true) {
      const why = String(Reflect.get(answer, "refused") ?? "there was nothing to undo");
      throw new ScenarioError("scenario.step.failed", `The undo changed nothing: ${why}`);
    }
  }

  /**
   * Always throws `scenario.step.needs-window`: there is no page without one.
   */
  get page(): MediaPage {
    throw needsWindow("What a page shows");
  }
}
