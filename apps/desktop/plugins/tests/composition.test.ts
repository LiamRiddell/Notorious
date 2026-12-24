/**
 * @module
 * The app's composition (ADR-0364): every plugin whose manifest names a package of its own is
 * composed exactly once for the page, and once for the core when it has commands, with the same
 * commands; each command a plugin package hands in is one its manifest owns, no pattern of its
 * manifest names nothing, no command is handed in twice, and each of its view commands has a
 * handler on the page. The registry the core makes from the list follows the plugins' switches.
 * Every block kind is drawn and shown once the page is composed, by a shared part or by the part
 * of the plugin that owns it, and each kind a plugin package hands in is one its manifest owns
 * (ADR-0364 addendum). The shared packages' rows that name a plugin package's command (Add
 * comment, the comment switches) name one the composition hands in, with an input it reads. Every
 * kind a plugin package owns has one model part in the list every process
 * that reads a board joins, the same one its page parts hand the page, and the join refuses nothing,
 * so every kind the protocol lists has a definition (ADR-0368).
 */
import "#every-plugin-model";
import { MODEL_REFUSALS } from "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { BLOCK_DEFINITIONS, BLOCK_KINDS, blockDefinition } from "@notorious/model/blocks";
import { drawingOf, FALLBACK_DRAWING } from "@notorious/canvas";
import { createPluginRegistry, createRegistry } from "@notorious/commands";
import {
  commandsOf,
  kindsOf,
  PluginHost,
  pluginOfCommand,
  pluginOfKind,
  PLUGINS,
} from "@notorious/plugins";
import { composePage } from "@notorious/app/page";
import { CORE_PLUGIN_PACKAGES } from "../core.ts";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";
import { MODEL_PLUGIN_PACKAGES } from "../model.ts";

/**
 * The plugins whose code lives in a package of its own.
 */
const EXTRACTED = PLUGINS.filter((plugin) => plugin.codePackage !== null);

/**
 * The plugins whose core takes a command list of its own beside the page's: the shapes plugin
 * names its outlines to an agent in English from its words, which the page never imports (ADR-0401,
 * #1895). The two lists hold the same commands.
 */
const SEPARATE_CORE_LISTS: ReadonlySet<string> = new Set(["shapes"]);

Deno.test("each plugin with a package of its own is composed once for the page, and for the core when it has commands", () => {
  assert(EXTRACTED.length > 1, "the stamps and timers plugins at least");
  for (const plugin of EXTRACTED) {
    const core = CORE_PLUGIN_PACKAGES.filter((one) => one.plugin === plugin.id);
    const page = PAGE_PLUGIN_PACKAGES.filter((one) => one.plugin === plugin.id);
    assertEquals(page.length, 1, `${plugin.id} for the page`);
    const commands = page[0]?.commands.commands.length ?? 0;
    assertEquals(core.length, commands > 0 ? 1 : 0, `${plugin.id} for the core`);
    if (commands === 0) continue;
    const named = (list: typeof core[0] | undefined) =>
      list?.commands.map((command) => command.name);
    if (SEPARATE_CORE_LISTS.has(plugin.id)) {
      // The core's list names what an agent is offered in English, so it is a list of its own,
      // with the page's names, in the page's order (#1895).
      assertEquals(named(page[0]?.commands), named(core[0]), `${plugin.id}: the same commands`);
    } else {
      assert(page[0]?.commands === core[0], `${plugin.id}: the page and the core take one list`);
    }
  }
  // Nothing is composed that is not a plugin with a package of its own.
  const ids = new Set(EXTRACTED.map((plugin) => plugin.id));
  for (const one of [...CORE_PLUGIN_PACKAGES, ...PAGE_PLUGIN_PACKAGES]) {
    assert(ids.has(one.plugin), `${one.plugin} names no package in its manifest`);
  }
});

Deno.test("a plugin package hands in only commands its manifest owns, and every pattern names one", () => {
  const seen = new Set<string>();
  // A command the manifest owns may still be the shared packages', planned by the board's actor
  // whatever the composition (the presence plugin's reactions and agent brings, ADR-0373).
  const shared = new Set(createRegistry().list().map((command) => command.name));
  for (const part of CORE_PLUGIN_PACKAGES) {
    const plugin = PLUGINS.find((one) => one.id === part.plugin);
    assert(plugin !== undefined, part.plugin);
    const names = part.commands.map((command) => command.name);
    for (const name of names) {
      assertEquals(pluginOfCommand(name), part.plugin, `${name} belongs to ${part.plugin}`);
      assert(!seen.has(name), `${name} is handed in twice`);
      seen.add(name);
    }
    for (const name of commandsOf(plugin.id).names) {
      assert(names.includes(name) || shared.has(name), `${plugin.id}: ${name}`);
    }
    for (const prefix of commandsOf(plugin.id).prefixes) {
      assert(
        [...names, ...shared].some((name) => name.startsWith(prefix)),
        `${plugin.id}: ${prefix} names nothing`,
      );
    }
  }
  // None of them is a command the shared packages already declare.
  for (const name of seen) assert(!shared.has(name), `${name} is declared twice`);
});

Deno.test("each view command of a plugin package has its handler on the page, and no handler is stray", () => {
  for (const part of PAGE_PLUGIN_PACKAGES) {
    const handlers = Object.keys(part.handlers ?? {});
    const views = part.commands.commands.filter((command) => command.kind === "view");
    for (const command of views) assert(handlers.includes(command.name), command.name);
    const names = part.commands.commands.map((command) => command.name);
    for (const name of handlers) assert(names.includes(name), `${part.plugin}: ${name}`);
  }
});

Deno.test("the core's registry made from the list follows each plugin's switch", () => {
  // From a device that turned every optional plugin off (the alpha starts its ship list on,
  // ADR-0424), with the developer switch open for the plugins the alpha holds back (ADR-0403).
  const off = PLUGINS.filter((plugin) => !plugin.core).map((plugin) => [plugin.id, false] as const);
  const host = new PluginHost({ stored: new Map(off), openUnreleased: true });
  const registry = createPluginRegistry(host, CORE_PLUGIN_PACKAGES);
  for (const part of CORE_PLUGIN_PACKAGES) {
    for (const command of part.commands) assertEquals(registry.get(command.name), undefined);
    // A plugin that depends on another (presentations on frames) is on once that one is too.
    const needs = PLUGINS.find((plugin) => plugin.id === part.plugin)?.dependsOn ?? [];
    for (const need of needs) host.set(need, true);
    host.set(part.plugin, true);
    for (const command of part.commands) assert(registry.get(command.name) !== undefined);
    host.set(part.plugin, false);
    for (const need of needs) host.set(need, null);
    for (const command of part.commands) assertEquals(registry.get(command.name), undefined);
  }
  const whole = createRegistry(CORE_PLUGIN_PACKAGES);
  assert(whole.get("app.timer.start") !== undefined, "the whole list holds the timers' commands");
});

/**
 * The plugin packages' commands that the shared packages' rows name, with an input each row gives:
 * the comments plugin's Add comment in the board's and a block's right-click menus and the
 * selection toolbar (#208), its switches in the board menu's and the main menu's View (#209), and
 * the history plugin's panel from the board menu's History row (#3999).
 */
const ROWS_HANDED_IN: readonly (readonly [string, unknown])[] = [
  ["app.comment.add", { block: "n1" }],
  ["app.comment.add", { at: { x: 120, y: -40 } }],
  ["app.comment.add", {}],
  ["app.comments.toggle", { visible: false }],
  ["app.comments.panel", { visible: true }],
  ["app.history.toggle", { visible: true }],
];

Deno.test("each plugin package command the shared rows name is handed in, and reads their input", () => {
  const registry = createRegistry(CORE_PLUGIN_PACKAGES);
  for (const [name, input] of ROWS_HANDED_IN) {
    const command = registry.get(name);
    assert(command?.kind === "view", name);
    command.input.read(input, "input");
    const page = PAGE_PLUGIN_PACKAGES.find((one) => one.plugin === pluginOfCommand(name));
    assert(page?.handlers?.[name] !== undefined, `${name} has a handler on the page`);
  }
});

Deno.test("every block kind is drawn and shown once the page is composed, each by its owner", () => {
  const refusals = composePage(PAGE_PLUGIN_PACKAGES);
  assertEquals(refusals.kinds, [], "no kind a plugin package hands in is refused");
  for (const kind of BLOCK_KINDS) {
    assert(drawingOf(kind) !== FALLBACK_DRAWING, `${kind} has a drawing`);
  }
  for (const part of PAGE_PLUGIN_PACKAGES) {
    for (const kind of part.blockKinds ?? []) {
      assertEquals(pluginOfKind(kind.kind), part.plugin, `${kind.kind} belongs to ${part.plugin}`);
      assert(drawingOf(kind.kind) === kind.drawing, `${kind.kind} is drawn by ${part.plugin}`);
    }
  }
});

Deno.test("each plugin package that owns a kind hands every process one model part, refused nowhere", () => {
  assertEquals(MODEL_REFUSALS, [], "the app's own list joins whole");
  // A kind the core defines needs no part: the frame, whose members the core keeps (ADR-0387).
  const coreDefines = (kind: string) => Object.hasOwn(BLOCK_DEFINITIONS, kind);
  const owners = EXTRACTED.filter((plugin) =>
    kindsOf(plugin.id).some((kind) => !coreDefines(kind))
  );
  for (const plugin of EXTRACTED.filter((each) => !owners.includes(each))) {
    const page = PAGE_PLUGIN_PACKAGES.find((part) => part.plugin === plugin.id);
    assertEquals(page?.model, undefined, `${plugin.id} hands the model nothing`);
    for (const kind of kindsOf(plugin.id)) {
      const view = page?.blockKinds?.find((part) => part.kind === kind)?.view;
      assert(view?.definition === blockDefinition(kind), `${kind}: the view names the core's`);
    }
  }
  // Every package has a model entry now (#1717); those that define a kind hand it to the page too.
  const defining = MODEL_PLUGIN_PACKAGES.filter((part) => part.kinds.length > 0);
  assertEquals(defining.map((part) => part.plugin), owners.map((plugin) => plugin.id));
  for (const plugin of owners) {
    const model = MODEL_PLUGIN_PACKAGES.find((part) => part.plugin === plugin.id);
    const page = PAGE_PLUGIN_PACKAGES.find((part) => part.plugin === plugin.id);
    assert(model !== undefined && page?.model === model, `${plugin.id}: one part, the page's too`);
    assertEquals(model.kinds.map((definition) => definition.kind), kindsOf(plugin.id));
    for (const definition of model.kinds) {
      assert(blockDefinition(definition.kind) === definition, `${definition.kind} is joined`);
      const view = page.blockKinds?.find((part) => part.kind === definition.kind)?.view;
      assert(view?.definition === definition, `${definition.kind}: the view names the same one`);
    }
  }
  for (const kind of BLOCK_KINDS) assert(blockDefinition(kind) !== undefined, `${kind} is known`);
});

Deno.test("each plugin's model entry declares its package's own release and a data version", async () => {
  for (const part of MODEL_PLUGIN_PACKAGES) {
    const folder = new URL(
      `../../../../packages/plugin-${kebab(part.plugin)}/deno.json`,
      import.meta.url,
    );
    const config: unknown = JSON.parse(await Deno.readTextFile(folder));
    assertEquals(part.release, Reflect.get(Object(config), "version"), part.plugin);
    assert(Number.isSafeInteger(part.version) && part.version >= 1, part.plugin);
  }
  assertEquals(
    MODEL_PLUGIN_PACKAGES.map((part) => part.plugin),
    PLUGINS.filter((plugin) => plugin.codePackage !== null).map((plugin) => plugin.id),
    "every package, once, in the table's order",
  );
});

/**
 * A plugin's id as its package's folder names it: `subBoards` is `sub-boards`.
 */
function kebab(id: string): string {
  return id.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}
