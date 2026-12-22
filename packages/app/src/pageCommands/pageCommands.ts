/**
 * @module
 *
 * The page commands: the registry of handlers and the class that runs a command on the page.
 */
import {
  ignoreExpected,
  InvalidOperationError,
  NotoriousError,
} from "@notorious/validation/errors";
import { PAGE_PLUGINS } from "../pagePlugins.ts";
import { withClearContent } from "../clearContent.ts";
import { BOARD_LINK_HANDLERS } from "../boardLinkHandlers.ts";
import { EXPORT_VIEW_HANDLERS } from "../exportViewHandlers.ts";
import { withGroupEntry } from "../groupEntry.ts";
import { quickCreated } from "../quickCreateKey.ts";
import { runSelection } from "../runSelection.ts";
import { withNoteMarkdown } from "../noteMarkdown.ts";
import { withNoteFit } from "../noteFit.ts";
import { type PluginId, pluginOfCommand } from "@notorious/plugins";
import { ownField } from "@notorious/validation";
import { type CommandRegistry, createPluginRegistry } from "@notorious/commands";
import { callInput } from "../edits.ts";
import type { PluginHandler } from "../plugins/pagePlugin.ts";
import type { BoardPort, RunOptions, ViewHandler } from "./pageCommandTypes.ts";
import { VIEW_HANDLERS } from "./pageViewHandlers.ts";

/**
 * The handlers by name, for names from outside: a `Map`, so `__proto__` finds nothing. The page's
 * own (Clear content's too) are here from the start; a plugin's join when the page is composed.
 */
const PAGE_HANDLERS = { ...VIEW_HANDLERS, ...BOARD_LINK_HANDLERS, ...EXPORT_VIEW_HANDLERS };

/**
 * Joins a plugin package's handlers (ADR-0364), each for a command its manifest owns and never
 * in place of the page's own; answers the names it left out, for the composition's test.
 */
export function joinPageHandlers(
  plugin: PluginId,
  handlers: Readonly<Record<string, PluginHandler>>,
): string[] {
  const refused: string[] = [];
  for (const [name, handler] of Object.entries(handlers)) {
    if (pluginOfCommand(name) !== plugin || HANDLERS.has(name)) refused.push(name);
    else HANDLERS.set(name, handler);
  }
  return refused;
}

/**
 * The registry the page reads commands from, made once: the core's commands, and each plugin's while
 * the page's plugin host (`pagePlugins.ts`) says the plugin is on.
 */
export const PAGE_REGISTRY: CommandRegistry = createPluginRegistry(PAGE_PLUGINS);

/**
 * A command the page cannot run, with the reason.
 */
export class PageCommandError extends InvalidOperationError {
  constructor(message: string) {
    super({ code: "command.refused", message, part: "page" });
    this.name = "PageCommandError";
  }
}

/**
 * The page's command runner over one board's screen.
 */
export class PageCommands {
  readonly #port: BoardPort;
  readonly #registry: CommandRegistry;

  constructor(port: BoardPort, registry: CommandRegistry = PAGE_REGISTRY) {
    this.#port = port;
    this.#registry = registry;
  }

  /**
   * The registry the commands come from.
   */
  get registry(): CommandRegistry {
    return this.#registry;
  }

  /**
   * A command's input read against its schema, or a PageCommandError.
   */
  #read(name: unknown, raw: unknown): { name: string; input: unknown } {
    const command = this.#registry.get(name);
    if (command === undefined) {
      const shown = typeof name === "string" ? JSON.stringify(name.slice(0, 64)) : typeof name;
      throw new PageCommandError(`${shown} is not a command`);
    }
    return { name: command.name, input: command.input.read(raw ?? {}, "input") };
  }

  /**
   * Whether a command can run now: it exists, takes the input, and its handler allows it (Enter
   * edits only one block, Delete needs a selection).
   */
  available(name: unknown, raw: unknown): boolean {
    try {
      const { name: command, input } = this.#read(name, raw);
      const handler = HANDLERS.get(command);
      return handler?.available?.(input, this.#port) ?? true;
    } catch (error) {
      // A name or input that does not read, or a handler that refuses with a typed error: not
      // available now. A fault of the page's own (a plain TypeError) is thrown on.
      ignoreExpected(error, NotoriousError);
      return false;
    }
  }

  /**
   * Runs a command: a view command on the screen, undo or redo, or an edit as one change.
   * Throws a PageCommandError (or the schema's InputError) for anything else.
   */
  run(name: unknown, raw: unknown = {}, options: RunOptions = {}): void {
    const { name: command, input } = this.#read(name, raw);
    const handler = HANDLERS.get(command);
    if (handler !== undefined) {
      handler.run(input, this.#port, options);
      return;
    }
    const selecting = this.#registry.selection(command);
    if (selecting !== undefined) {
      runSelection(this.#port, selecting, input);
      return;
    }
    if (command === "board.history.undo" || command === "board.history.redo") {
      this.#port.history(command === "board.history.undo" ? "undo" : "redo");
      return;
    }
    if (this.#registry.edit(command) !== undefined) {
      if (quickCreated(command, input, this.#port)) return;
      this.#port.run([{ command, input: callInput(this.#withView(command, input)) }]);
      return;
    }
    throw new PageCommandError(`${command} is not run from the page`);
  }

  /**
   * The input with the view on screen as the start view's rectangle, when "Set start view" names
   * none: from the page it means "what I see now"; an agent with no view gets the bounds of the
   * board's blocks instead.
   */
  #withView(command: string, input: unknown): unknown {
    if (command !== "board.startview.set" || ownField(input, "rect") !== undefined) return input;
    const rect = this.#port.visibleRect();
    return rect === null ? input : { rect };
  }

  /**
   * Opens an edit of the one selected block with its text replaced by `text` (type-to-edit).
   * Opening an edit changes no board data, so it is not a command (ADR-0024).
   */
  typeInto(text: string): void {
    if (typeof text === "string") this.#port.typeInto(text);
  }
}

const HANDLERS = new Map<string, ViewHandler>(
  withGroupEntry(withNoteFit(withNoteMarkdown(withClearContent(PAGE_HANDLERS)))),
);
