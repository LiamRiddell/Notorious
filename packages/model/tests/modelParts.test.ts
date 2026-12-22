/**
 * @module
 * A plugin package's model part (#1590, ADR-0368): the definitions of the kinds it owns and its
 * own migration steps, checked whole before anything joins the model. Ordinary: a part of the
 * stamps plugin's kind joins, once, and the model then reads the kind. Hostile: prototype names as
 * a plugin, a kind or a step; a kind a core kind holds, another plugin's kind, a kind no build
 * lists; a definition `defineBlock` did not make or would refuse; oversized nouns, columns,
 * sections, choices and lists; a getter that throws; steps of another plugin, of a version the
 * plugin never is at, not listed, twice, or without a function; a step that throws, which leaves
 * the board as it was; a writer that throws, which refuses the export whole. Each is named, never
 * thrown, and the model keeps what it had.
 */
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { PluginId } from "@notorious/plugins";
import {
  BLOCK_DEFINITIONS,
  type BlockDefinition,
  blockDefinition,
  defineBlock,
  isBlockKind,
  kindNouns,
} from "../blocks.ts";
import {
  checkModelPart,
  joinModelParts,
  MAX_PART_CHOICES,
  MAX_PART_COLUMNS,
  MAX_PART_KINDS,
  MAX_PART_STEPS,
  MAX_PART_WORD,
  type ModelPart,
  type PluginStep,
  pluginSteps,
} from "../plugin.ts";
import { Board, boardToMarkdown, migratePlugins, pluginVersionOf } from "../module.ts";

/**
 * A stand-in for the stamp's definition, as the stamps plugin's model part hands it in: a
 * sticky's rules under the stamp's name.
 */
const STAND_IN = defineBlock({
  ...BLOCK_DEFINITIONS.textBlock,
  kind: "stamp",
  noun: { bare: "stamp", indefinite: "a stamp", plural: "stamps" },
});

/**
 * A part of the stamps plugin handing in `kinds` and `migrations`.
 */
function part(
  kinds: readonly BlockDefinition[] = [STAND_IN],
  migrations: readonly PluginStep[] = [],
  plugin: string = "stamps",
  version = 1,
): ModelPart {
  const blockKinds = plugin === "stamps" ? ["stamp"] : [];
  return {
    plugin,
    release: "0.15.0",
    version,
    blockKinds,
    commands: NO_COMMANDS,
    kinds,
    migrations,
  };
}

/**
 * A part of the stamps plugin at data version 2, whose steps from 1 its data reaches.
 */
function atTwo(migrations: readonly PluginStep[]): ModelPart {
  return part([], migrations, "stamps", 2);
}

const NO_COMMANDS = { names: [], prefixes: [] };

/**
 * A step of the stamps plugin from `from`.
 */
function step(from: number, migrate: PluginStep["migrate"] = () => {}): PluginStep {
  return { plugin: "stamps", from, describe: `stamps ${from} to ${from + 1}`, migrate };
}

/**
 * The reasons a check gave, by what was refused.
 */
function reasons(checked: ReturnType<typeof checkModelPart>): string[] {
  return checked.refused.map((refusal) => `${refusal.what}: ${refusal.reason}`);
}

/**
 * A definition with `key` set to `value`, frozen as `defineBlock` leaves one, never checked.
 */
function frozenWith(key: string, value: unknown): BlockDefinition {
  const made = { ...STAND_IN };
  Reflect.set(made, key, value);
  return Object.freeze(made);
}

Deno.test("model parts: a part of the kind its plugin owns is accepted whole, and joins nothing", () => {
  const checked = checkModelPart(part());
  assertEquals(checked.refused, []);
  assertEquals(checked.kinds, [STAND_IN]);
  assertEquals(checked.steps, []);
  assertEquals(blockDefinition("stamp"), undefined, "a check joins nothing");
});

Deno.test("model parts: a part of no plugin, or of one with no package, is refused whole", () => {
  for (const plugin of [...PROTOTYPE_WORDS, "", "Stamps", "stаmps", "<script>", "unicorn"]) {
    const checked = checkModelPart(part([STAND_IN], [], plugin));
    assertEquals(checked.kinds, [], plugin);
    assertEquals(checked.refused[0]?.what, "part", plugin);
  }
  // A core plugin's code lives in the shared packages, so it hands in no part. The connectors
  // plugin was the example until its code moved into a package of its own (#1639).
  assertEquals(reasons(checkModelPart(part([], [], "notes"))), [
    "part: is of a plugin with no package of its own",
  ]);
  const hostile: unknown = { plugin: 7, kinds: "stamp", migrations: null };
  assertEquals(Reflect.apply(checkModelPart, undefined, [hostile]).refused[0]?.what, "part");
});

Deno.test("model parts: lists past their limits are refused whole", () => {
  const many = Array.from({ length: MAX_PART_KINDS + 1 }, () => STAND_IN);
  assertEquals(checkModelPart(part(many)).refused[0]?.what, "part");
  const steps = Array.from({ length: MAX_PART_STEPS + 1 }, () => step(1));
  assertEquals(checkModelPart(atTwo(steps)).refused[0]?.what, "part");
});

Deno.test("model parts: a kind its plugin does not own, or a core kind's name, is refused by name", () => {
  // A shared kind's own definition, another kind of the stamps plugin's and one no build lists.
  const note = BLOCK_DEFINITIONS.note;
  const clash = defineBlock({ ...BLOCK_DEFINITIONS.note, noun: STAND_IN.noun });
  const checked = checkModelPart(part([note, clash, frozenWith("kind", "hologram")]));
  assertEquals(checked.kinds, []);
  assertEquals(checked.refused.map((refusal) => refusal.name), ["note", "note", "hologram"]);
  for (const refusal of checked.refused) {
    assertEquals(refusal.reason, "names a kind the stamps plugin does not own");
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(checkModelPart(part([frozenWith("kind", word)])).kinds, [], word);
  }
  // The notes plugin owns the note, but the note's definition is the core's: never replaced, and
  // a part that claims the note's kind is refused whole.
  const replaced = checkModelPart({
    ...part([clash], [], "stamps"),
    blockKinds: ["stamp", "note"],
  });
  assertEquals(reasons(replaced), ["part: claims the kind note, which notes owns"]);
  assert(blockDefinition("note") === BLOCK_DEFINITIONS.note);
});

Deno.test("model parts: a definition defineBlock did not make, or would refuse, is refused", () => {
  const unfrozen = { ...STAND_IN };
  assertEquals(reasons(checkModelPart(part([unfrozen]))), ["kind: was not made by defineBlock"]);
  const tiny = frozenWith("defaultSize", { w: 0, h: 0 });
  assertEquals(
    checkModelPart(part([tiny])).refused[0]?.reason,
    "could not be read as a definition",
  );
  const nothing = checkModelPart(part([JSON.parse("null")]));
  assertEquals(reasons(nothing), ["kind: is no definition"]);
});

Deno.test("model parts: oversized nouns, columns, sections and choices are refused", () => {
  const long = "s".repeat(MAX_PART_WORD + 1);
  const noun = frozenWith("noun", { bare: long, indefinite: "a stamp", plural: "stamps" });
  const columns = Array.from({ length: MAX_PART_COLUMNS + 1 }, (_, at) => `column${at}`);
  const csv = frozenWith("formats", {
    ...STAND_IN.formats,
    csv: { columns, row: () => columns },
  });
  const section = frozenWith("formats", {
    ...STAND_IN.formats,
    markdown: { section: long, entry: () => "" },
  });
  const choices = Array.from({ length: MAX_PART_CHOICES + 1 }, (_, at) => `choice${at}`);
  const style = frozenWith("style", {
    stamp: { type: "choice", group: "block", choices, default: "choice0" },
  });
  const checked = checkModelPart(part([noun, csv, section, style]));
  assertEquals(checked.kinds, []);
  assertEquals(reasons(checked), [
    "kind: has a noun too long",
    "kind: writes too many CSV columns",
    "kind: names a section too long",
    `kind: declares more than ${MAX_PART_CHOICES} choices for a style`,
  ]);
});

Deno.test("model parts: a definition whose fields throw when read is refused, never thrown", () => {
  const hostile = Object.freeze(
    Object.defineProperty({ ...STAND_IN }, "noun", {
      get: () => {
        throw new TypeError("a hostile getter");
      },
      enumerable: true,
    }),
  );
  const checked = checkModelPart(part([hostile]));
  assertEquals(reasons(checked), ["kind: could not be read as a definition"]);
});

Deno.test("model parts: steps are checked against the manifest the plugin's data follows", () => {
  // At version 1 the stamps plugin's data has no step to take.
  assertEquals(reasons(checkModelPart(part([], [step(1)]))), [
    "step: starts from a version the stamps plugin's data is never at",
  ]);
  const accepted = checkModelPart(atTwo([step(1)]));
  assertEquals(accepted.refused, []);
  assertEquals(accepted.steps.length, 1);
  const tables: PluginId = "tables";
  const other = { ...step(1), plugin: tables };
  const noFunction = { ...step(1), migrate: Reflect.get({}, "migrate") };
  const wordy = { ...step(1), describe: "x".repeat(201) };
  const refused = checkModelPart(atTwo([other, step(0), step(2), noFunction, wordy]));
  assertEquals(reasons(refused), [
    "step: is not the stamps plugin's",
    "step: starts from a version the stamps plugin's data is never at",
    "step: starts from a version the stamps plugin's data is never at",
    "step: has no migration",
    "step: has no short description",
  ]);
  for (const word of PROTOTYPE_WORDS) {
    const named = { ...step(1), plugin: JSON.parse(JSON.stringify(word)) };
    assertEquals(checkModelPart(atTwo([named])).steps, [], word);
  }
});

Deno.test("model parts: a step that throws leaves the board as it was, named", () => {
  const throws = step(1, () => {
    throw new TypeError("a broken step");
  });
  const checked = checkModelPart(atTwo([throws]));
  assertEquals(checked.refused, []);
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180, text: "a" });
  board.commit("a note");
  const before = board.document.exportCanonicalSnapshot();
  const result = migratePlugins(board.document, new Set(["stamps"]), {
    steps: checked.steps,
    targets: new Map<PluginId, number>([["stamps", 2]]),
  });
  assertEquals(result.migrated, []);
  assertEquals(result.left.map((left) => [left.plugin, left.reason]), [["stamps", "failed"]]);
  assertEquals(board.document.exportCanonicalSnapshot(), before, "the board is as it was");
  assertEquals(pluginVersionOf(board.document, "stamps"), 1);
});

Deno.test("model parts: a writer that throws refuses the export whole, with no file written", () => {
  const throwing = frozenWith("formats", {
    ...STAND_IN.formats,
    markdown: {
      section: "Stamps",
      entry: () => {
        throw new TypeError("a broken writer");
      },
    },
  });
  const block = Board.create();
  block.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180, text: "kept" });
  const blocks = [...block.blocks().values()].map((one) => ({ ...one, kind: "stamp" as const }));
  const board = { name: "Board", blocks, connectors: [], results: new Map() };
  const lookup = (kind: unknown) => kind === "stamp" ? throwing : blockDefinition(kind);
  assertThrows(() => boardToMarkdown(board, lookup), TypeError, "a broken writer");
});

Deno.test("model parts: a part joins once, and the model then reads its kind", () => {
  assertFalse(isBlockKind("stamp"));
  assertFalse(kindNouns().includes("a stamp"));
  const stamps = part();
  assertEquals(joinModelParts([stamps]), []);
  assert(blockDefinition("stamp") === STAND_IN, "the definition handed in, not a copy");
  assert(isBlockKind("stamp"));
  assert(kindNouns().includes("a link card or a stamp"), kindNouns());
  // The same part again, and another part of the same kind, change nothing.
  assertEquals(joinModelParts([stamps]), []);
  const second = defineBlock({ ...STAND_IN, defaultSize: { w: 60, h: 60 } });
  assertEquals(joinModelParts([part([second])]).map((refusal) => refusal.reason), [
    "is a second declaration of its plugin",
  ]);
  assert(blockDefinition("stamp") === STAND_IN);
  assertEquals(pluginSteps(), []);
  // The model reads a block of the kind now, as it reads a shared kind's.
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "stamp", x: 0, y: 0, w: 48, h: 48 });
  assertEquals(board.block("s1")?.kind, "stamp");
});
