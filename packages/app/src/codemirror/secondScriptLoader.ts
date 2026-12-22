/**
 * @module
 * Brings the page's second script in (ADR-0167). The second script carries CodeMirror's view and
 * commands. The page's Content Security Policy names it by its hash and allows no script source,
 * so the script cannot be fetched from anywhere: the core hands its text over through a bound
 * function, and the page runs it as an inline script, which the browser permits only when the
 * text hashes to what the policy names.
 *
 * The loader does not trust the text either. It hashes the text itself and refuses a mismatch
 * before anything runs, hands the script the one copy of CodeMirror's state package the first
 * script uses (so both agree on every class), reads what the script hands back through a slot it
 * opens and closes around the run, and checks the result's shape. Every refusal is an Error that
 * says why; the editor then stays on its read-only card with a visible notice, and the next edit
 * tries again.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Editor as Editor wants CodeMirror
 *   participant Loader as secondScriptLoader
 *   participant Core as Core (bound function)
 *   participant Browser as Browser (policy)
 *   Editor->>Loader: load()
 *   Loader->>Core: notoriousSecondScript()
 *   Core-->>Loader: the script's text
 *   Loader->>Loader: hash the text, compare with the page's meta
 *   Loader->>Browser: run as an inline script (slot open)
 *   Browser-->>Loader: the script hands over view and commands
 *   Loader-->>Editor: ready, or an Error that says why
 * ```
 */
import type * as state from "@codemirror/state";
import { readSlices } from "../messages/lazyHost.ts";
import type { Handoff } from "./handoff.ts";
import {
  FormatError,
  IOError,
  LimitExceededError,
  NotFoundError,
  NotSupportedError,
  UnauthorizedError,
  UnexpectedError,
} from "@notorious/validation/errors";

/**
 * The failures of a load of the second script the page has an answer ready for (it goes on
 * without the editor or the screens it carries): a script or an answer that does not read or
 * match (FormatError), the core not handing it over (IOError), a page that names none
 * (NotFoundError), an app that offers none (NotSupportedError), one too large
 * (LimitExceededError), and one the page's policy refused (UnauthorizedError).
 */
export const SECOND_SCRIPT_REFUSALS = [
  FormatError,
  IOError,
  NotFoundError,
  NotSupportedError,
  LimitExceededError,
  UnauthorizedError,
] as const;
import {
  type CodemirrorHost,
  type CodemirrorSource,
  EDITOR_PART_NAMES,
  SCREEN_PART_NAMES,
  type ScreenParts,
} from "./hostShape.ts";

/**
 * The largest second script the loader accepts, in characters. The real one is under a megabyte;
 * the limit stops a hostile or broken core handing over something that would exhaust memory.
 */
export const MAX_SECOND_SCRIPT_LENGTH = 8_000_000;

export { type Handoff, HANDOFF_KEY, isHandoff } from "./handoff.ts";

/**
 * The slot's two ends, over the global object or a fake in a test.
 */
export interface HandoffSlot {
  open(handoff: Handoff): void;
  read(): Handoff | undefined;
  close(): void;
}

/**
 * Everything the loader needs of the page, so a test gives its own.
 */
export interface SecondScriptPort {
  /**
   * Asks the core for the script's text (the bound function). Anything may come back.
   */
  request(): Promise<unknown>;
  /**
   * The hash the page's head names for the script, or undefined when it names none.
   */
  expectedHash(): string | undefined;
  /**
   * The base64 SHA-256 of the text, or undefined when the page cannot hash.
   */
  hash(text: string): Promise<string | undefined>;
  /**
   * Runs the text as an inline script. Resolves once it has run; rejects with an Error when the
   * browser refused it.
   */
  run(text: string): Promise<void>;
  /**
   * The state package the first script uses.
   */
  readonly state: typeof state;
  /**
   * The other packages the second script takes from the first, by the name it asks for them
   * (React, its JSX runtime and the kit, for the screens it carries).
   */
  readonly shared?: Readonly<Record<string, unknown>> | undefined;
  readonly slot: HandoffSlot;
}

/**
 * Whether a value is an object (or function) that can hold properties.
 */
function isReadable(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

/**
 * Whether `parts` holds every editor part (`editorParts.ts`) as a function.
 */
function hasEveryPart(parts: unknown): boolean {
  return isReadable(parts) &&
    EDITOR_PART_NAMES.every((name) => typeof Reflect.get(parts, name) === "function");
}

/**
 * Whether `screens` holds every screen (`screenParts.ts`) as a function.
 */
function hasEveryScreen(screens: unknown): screens is ScreenParts {
  return isReadable(screens) &&
    SCREEN_PART_NAMES.every((name) => typeof Reflect.get(screens, name) === "function");
}

/**
 * The screens the script handed back, each read once, or undefined when it held none or not every
 * one is a function.
 */
function readScreens(screens: unknown): ScreenParts | undefined {
  return hasEveryScreen(screens)
    ? Object.freeze({
      CrashScreen: screens.CrashScreen,
      CrashDetails: screens.CrashDetails,
      CrashReports: screens.CrashReports,
      RecoveryBanner: screens.RecoveryBanner,
      RegionCard: screens.RegionCard,
      RecoveredNotice: screens.RecoveredNotice,
      startPageWatch: screens.startPageWatch,
      sessionKeptStore: screens.sessionKeptStore,
    })
    : undefined;
}

/**
 * Whether the second script handed back what the editors need: an object with CodeMirror's view
 * (its editor class), its commands (the history extension) and every editor part. Checked by
 * shape, since the script's text is all that is known of it.
 */
export function isCodemirrorHost(result: unknown): result is CodemirrorHost {
  if (!isReadable(result)) return false;
  const view: unknown = Reflect.get(result, "view");
  const commands: unknown = Reflect.get(result, "commands");
  return isReadable(view) && typeof Reflect.get(view, "EditorView") === "function" &&
    isReadable(commands) && typeof Reflect.get(commands, "history") === "function" &&
    hasEveryPart(Reflect.get(result, "parts"));
}

/**
 * Reads the libraries the second script handed back, or explains what is wrong with them.
 */
export function readHost(result: unknown): CodemirrorHost {
  if (!isCodemirrorHost(result)) {
    throw new FormatError({
      message: isReadable(result)
        ? "the second script handed back no editor view, no editing commands or not every editor part"
        : "the second script handed back nothing",
      part: "page",
    });
  }
  return Object.freeze({
    view: result.view,
    commands: result.commands,
    // Only the named parts are kept, read once, so nothing else the script set comes along.
    parts: Object.freeze({
      hiddenCharacterMarkers: result.parts.hiddenCharacterMarkers,
      noteSuggestions: result.parts.noteSuggestions,
    }),
    messages: readSlices(Reflect.get(result, "messages")),
    // The plugins' words are read as the slices are: plugin ids have the form of slice names.
    pluginWords: readSlices(Reflect.get(result, "pluginWords")),
    screens: readScreens(Reflect.get(result, "screens")),
  });
}

/**
 * Fetches, verifies and runs the second script, and answers the libraries it hands back. Rejects
 * with one of `SECOND_SCRIPT_REFUSALS`, saying why, when any step is refused.
 */
export async function loadSecondScript(port: SecondScriptPort): Promise<CodemirrorHost> {
  const expected = port.expectedHash();
  if (expected === undefined) {
    throw new NotFoundError({ message: "the page names no second script", part: "page" });
  }
  const text = await port.request();
  if (typeof text !== "string" || text.length === 0) {
    throw new FormatError({ message: "the core sent no second script", part: "page" });
  }
  if (text.length > MAX_SECOND_SCRIPT_LENGTH) {
    throw new LimitExceededError({ message: "the second script is too large", part: "page" });
  }
  const actual = await port.hash(text);
  if (actual !== undefined && actual !== expected) {
    throw new FormatError({
      message: "the second script does not match the hash the page names; it was refused",
      part: "page",
    });
  }
  port.slot.open(
    port.shared === undefined ? { state: port.state } : { state: port.state, shared: port.shared },
  );
  try {
    await port.run(text);
    return readHost(port.slot.read()?.result);
  } finally {
    // Closed whatever happened, so a script delivered again later finds no slot and does nothing.
    port.slot.close();
  }
}

/**
 * A source that loads the second script on first use and keeps what it loaded. Calls made while
 * a load is under way share it; a refused load is forgotten, so the next call tries again.
 */
export function scriptedCodemirror(port: SecondScriptPort): CodemirrorSource {
  let host: CodemirrorHost | undefined;
  let pending: Promise<CodemirrorHost> | null = null;
  return Object.freeze({
    loaded: () => host,
    load: (): Promise<CodemirrorHost> => {
      if (host !== undefined) return Promise.resolve(host);
      pending ??= loadSecondScript(port).then(
        (loaded) => {
          host = loaded;
          pending = null;
          return loaded;
        },
        (thrown: unknown) => {
          pending = null;
          throw UnexpectedError.from(thrown, "page");
        },
      );
      return pending;
    },
  });
}
