/**
 * @module
 * The hands a step file brings (#4314, ADR-0718): what one feature does to the app and sees of it
 * that the world has no verb for. They are a class of the feature's own. A step asks the world for
 * it, `world.hands(Shapes)`, and the world makes it the first time, from the place below, and keeps
 * it until the scenario ends. So a feature adds files of its own and changes none of the runner's.
 *
 * ```mermaid
 * flowchart LR
 *   STEP["a step"] -->|"world.hands(Shapes)"| WORLD["World"]
 *   WORLD -->|"makes it once, from a HandsPlace"| HANDS["Shapes"]
 *   HANDS -->|"core(), window(), closes(), keeps()"| WORLD
 * ```
 */
import type { AppCore, AppCoreOptions } from "@notorious/core";
import { type AppState, isWithin } from "@notorious/vault";
import { basename, dirname, join, resolve } from "@std/path";
import { ScenarioError } from "./gherkin.ts";
import type { RunKind, Theme } from "./select.ts";
import { folderName, type PagePerson } from "./window.ts";
import type { World } from "./world.ts";

/**
 * What hands never start a core with. The world gives every core its own folders, person, parts and
 * the plugins a new person has on, and only a scenario's tag opens a held back feature.
 */
type WorldsOwn =
  | "unreleasedPlugins"
  | "pluginDefaults"
  | "appState"
  | "person"
  | "defaultLocation"
  | "journalFolder"
  | "pluginCommands"
  | "boardWorker";

/**
 * What a scenario's core can be started with beside what the world gives every core. The type of an
 * option is taken from here, such as `NonNullable<CoreChange["updates"]>`.
 */
export type CoreChange = Partial<Omit<AppCoreOptions, WorldsOwn>>;

/**
 * The options of `CoreChange` that are a folder.
 */
type FolderOption = Extract<keyof CoreChange, `${string}Folder`>;

/**
 * Keeps what shows why a step failed in `folder`, which is there. `words` are the run's name and
 * the step.
 */
export type KeepEvidence = (folder: string, words: string) => Promise<void>;

/**
 * One thing to keep when a step fails, by the name its folder gets.
 */
export interface Evidence {
  readonly name: string;
  readonly keep: KeepEvidence;
}

/**
 * What hands reach of their scenario. The core and the window are asked for each time they are
 * used and never kept: a restart makes new ones. Everything about the window throws
 * `scenario.step.needs-window` in a run that has none.
 */
export interface HandsPlace {
  /**
   * The scenario's world, with every verb a step has: its board, its folder, the person.
   */
  readonly world: World;
  /**
   * The app's state, which outlives a restart of the core.
   */
  readonly appState: AppState;
  readonly kind: RunKind;
  readonly theme: Theme;
  /**
   * The core running now.
   */
  core(): AppCore;
  /**
   * Starts the core again with `options` beside what it has, and keeps them for every later start.
   * It opens the vault it had open, if there was one, and ends an agent's connection, so it belongs
   * in the first Given. Options the core has already change nothing. Throws `scenario.invalid` when
   * the scenario gave one of them another value, when one leads out of the scenario's folder, and for
   * `unreleasedPlugins`, since only the tag `@held:<feature id>` opens a held back feature.
   */
  coreStartsWith(options: CoreChange): Promise<void>;
  /**
   * The app's window the person is at, with its page.
   */
  window(): PagePerson;
  /**
   * Runs `script` on the page before the app's own scripts, in every window from here on. When the
   * person's window is open it is opened again, which closes the others.
   */
  windowOpensWith(script: string): Promise<void>;
  /**
   * Opens the app's window on what there is: the scenario's board, Home, or the first setup when
   * there is no vault. Every window that is open is closed first. The world's own ways to make a
   * vault open it already.
   */
  opensWindow(): Promise<void>;
  /**
   * One more window of the app on the same core and board, for a second person. The world closes it
   * with the first one, which a restart does too, and keeps its trace and picture as it does those.
   */
  opensAnotherWindow(): Promise<PagePerson>;
  /**
   * Makes the scenario about the board whose id is `board`, called `name`, which the hands brought.
   */
  isAbout(board: string, name: string): void;
  /**
   * Runs `close` when the scenario ends, whether it held or not: the last one given first, each
   * also when another fails, and all before the window, the core and the folder go. Only a step that
   * quits the app closes the window and the core sooner. Say it as soon as there is something to
   * close.
   */
  closes(close: () => Promise<void> | void): void;
  /**
   * Has `keep` add to the evidence of a `@window` run that fails, in a folder of its own whose name
   * is made from `name`. It runs before anything is closed.
   */
  keeps(name: string, keep: KeepEvidence): void;
}

/**
 * A class of hands. It is made at once, with nothing opened yet: what takes time is a method.
 */
export type HandsKind<Made extends object> = new (place: HandsPlace) => Made;

/**
 * The refusal of hands asked for, or something opened, once the scenario is over.
 */
function isOver(what: string): ScenarioError {
  return new ScenarioError("scenario.invalid", `The scenario is over, and ${what}`);
}

/**
 * The hands of one scenario, what they opened and what they keep when a step fails.
 */
export class ScenarioHands {
  readonly #place: HandsPlace;
  readonly #made = new Map<HandsKind<object>, object>();
  readonly #opened = new AsyncDisposableStack();
  readonly #evidence: Evidence[] = [];

  /**
   * Makes the hands of the scenario that is at `place`. They all get the one place, so none can
   * change it.
   */
  constructor(place: Omit<HandsPlace, "closes" | "keeps">) {
    this.#place = Object.freeze<HandsPlace>({
      ...place,
      closes: (close) => {
        if (this.#opened.disposed) throw isOver("what was opened now would stay open");
        this.#opened.defer(close);
      },
      keeps: (name, keep) => void this.#evidence.push({ name, keep }),
    });
  }

  /**
   * What the hands keep when a step fails, in the order they said so.
   */
  get evidence(): readonly Evidence[] {
    return this.#evidence;
  }

  /**
   * The scenario's one `kind`, made when it is first asked for. The class itself is the key, so two
   * features never meet, whatever they call theirs. Throws `scenario.invalid` for a class that is
   * first asked for once the scenario is over.
   */
  of<Made extends object>(kind: HandsKind<Made>): Made {
    const had = this.#made.get(kind);
    if (had instanceof kind) return had;
    if (this.#opened.disposed) throw isOver(`has no ${String(kind.name)}`);
    const made = new kind(this.#place);
    this.#made.set(kind, made);
    return made;
  }

  /**
   * Closes everything the hands opened, the last first, each also when another did not close, and
   * then throws what failed.
   */
  async close(): Promise<void> {
    await this.#opened.disposeAsync();
  }
}

/**
 * Where `path`, which is under a folder that is there, really is: a folder on the way to it can be a
 * link to somewhere else.
 */
async function realPlaceOf(path: string): Promise<string> {
  try {
    return await Deno.realPath(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    return join(await realPlaceOf(dirname(path)), basename(path));
  }
}

/**
 * Throws `scenario.invalid` when a folder or a file `change` names is not inside `root`, the folder
 * of the scenario: what the core wrote there, the next scenario would find.
 */
export async function refusesOutside(root: string, change: CoreChange): Promise<void> {
  // A new option that is a folder does not pass the type check until it is here.
  const folders: Record<FolderOption, string | null | undefined> = {
    searchFolder: change.searchFolder,
    previewFolder: change.previewFolder,
    relationshipFolder: change.relationshipFolder,
    modelListFolder: change.modelListFolder,
  };
  const places = {
    ...folders,
    "exchangeRates.file": change.exchangeRates?.file,
    "embedPreviews.folder": change.embedPreviews?.folder,
    "linkPreviews.folder": change.linkPreviews?.folder,
  };
  for (const [option, path] of Object.entries(places)) {
    if (path === undefined || path === null) continue;
    const named = resolve(path);
    if (isWithin(root, named) && isWithin(root, await realPlaceOf(named))) continue;
    throw new ScenarioError(
      "scenario.invalid",
      `"${option}" leads out of the scenario's folder. Give it a path under world.root`,
    );
  }
}

/**
 * `had` with `more` beside it. Throws `scenario.invalid` when both have an option with two values,
 * since two features cannot each give the core their own, and when `more` would open the held back
 * features, which a result could not tell from a released one.
 */
export function coreChangeOf(had: CoreChange, more: CoreChange): CoreChange {
  if (Object.hasOwn(more, "unreleasedPlugins")) {
    throw new ScenarioError(
      "scenario.invalid",
      'Hands cannot open a held back feature with "unreleasedPlugins". ' +
        "Tag the scenario @held:<feature id>",
    );
  }
  for (const [option, value] of Object.entries(more)) {
    if (!Object.hasOwn(had, option) || Reflect.get(had, option) === value) continue;
    throw new ScenarioError(
      "scenario.invalid",
      `The scenario starts its core with two different "${option}"`,
    );
  }
  return { ...had, ...more };
}

/**
 * Has each of `evidence` keep what it has in a folder of its own under `folder`, numbered so two of
 * one name stay apart. One that fails says why in `not-kept.txt` in its folder: the failure to tell
 * is the step's, and the others are still kept.
 */
export async function keepsEach(
  evidence: readonly Evidence[],
  folder: string,
  words: string,
): Promise<void> {
  for (const [at, { name, keep }] of evidence.entries()) {
    const into = join(folder, `${at + 1}-${folderName(name)}`);
    await Deno.mkdir(into, { recursive: true });
    try {
      await keep(into, words);
    } catch (error) {
      await Deno.writeTextFile(join(into, "not-kept.txt"), Deno.inspect(error));
    }
  }
}
