/**
 * @module
 * A plugin package's model part (#1590, ADR-0368): the definitions of the block kinds it owns
 * (schema, sizes, rules and its Markdown, CSV and JSON Canvas writers) and its own migration
 * steps, handed to the model of every process that reads a board. The app composes each such
 * process (the core, the page and the five board-reading workers) with the same fixed list
 * (`apps/desktop/plugins/model.ts`), joined before anything reads a block; nothing is loaded by
 * name, path or address. A part is data and pure functions: it reads and writes nothing but the
 * values it is handed, so a worker composed with it keeps exactly the fence it had.
 *
 * Every part is checked whole before anything of it joins: the plugin's declaration first (its
 * release, data version, kinds, content types and commands, refused by name when another plugin
 * owns one, when a step starts from a version its data never reaches, or when it is older than what
 * this device last ran, `@notorious/plugins`' `declarationProblem`), then each definition (a kind the
 * part declares, made by `defineBlock` and within the sizes below), each step and each content type.
 * What is refused is named, never thrown, so a refused part leaves its kinds to the placeholder path
 * (a kind this process does not know, kept byte for byte) and the process keeps running.
 *
 * ```mermaid
 * flowchart LR
 *   LIST["The app's list of model parts"] --> CHECK["checkModelPart: manifest, kinds, sizes, steps"]
 *   CHECK -->|"refused"| NAMED["Named in the refusals, nothing joins"]
 *   CHECK -->|"accepted"| KINDS["joinBlockDefinition: the model's Map of definitions"]
 *   CHECK -->|"accepted"| STEPS["joinPluginStep: the plugin step table"]
 *   KINDS --> READERS["blockDefinition, exports, the board's reads"]
 *   STEPS --> RUN["migratePlugins in the board workers"]
 * ```
 */
import { ArgumentError, fallbackWhenExpected } from "@notorious/validation/errors";
import {
  CONTENT_CAPS,
  type ContentTypePart,
  declarationProblem,
  joinPluginDeclaration,
  type LastRan,
  type PluginCommands,
  type PluginDeclaration,
  type PluginId,
  pluginOf,
} from "@notorious/plugins";
import { type BlockDefinition, defineBlock } from "./blocks/definition.ts";
import { blockDefinition, joinBlockDefinition } from "./blocks/registry.ts";
import type { StyleDeclarations } from "./blocks/style.ts";
import { hasPluginStep, joinPluginStep, type PluginStep } from "./migrations/pluginStepTable.ts";
import { contentTypeProblem, joinContentType } from "./content/contentTypeTable.ts";

/**
 * What a plugin package hands the model, its model entry (ADR-0406 §4, #1717): its plugin's id,
 * its release (the package's `deno.json` version) and data version, the block kinds and commands
 * it owns, the definitions of the kinds it defines, its own migration steps, oldest first, and the
 * content types it owns, whose readers every process runs whatever the plugin's switch says. The
 * plugins table keeps none of these; they join from here.
 */
export interface ModelPart {
  readonly plugin: string;
  readonly release: string;
  readonly version: number;
  readonly blockKinds: readonly string[];
  readonly commands: PluginCommands;
  readonly kinds: readonly BlockDefinition[];
  readonly migrations: readonly PluginStep[];
  readonly contentTypes?: readonly ContentTypePart[];
}

/**
 * One thing of a part that was refused: the part as a whole, one kind or one step, by name, and
 * why. The reason names no text of a board.
 */
export interface ModelRefusal {
  readonly plugin: string;
  readonly what: "part" | "kind" | "step" | "type";
  readonly name: string;
  readonly reason: string;
}

/**
 * What a part's check accepted, and what it refused.
 */
export interface CheckedPart {
  readonly kinds: readonly BlockDefinition[];
  readonly steps: readonly PluginStep[];
  readonly contentTypes: readonly ContentTypePart[];
  readonly refused: readonly ModelRefusal[];
}

/**
 * The most kinds one part may hand in: more than any plugin owns.
 */
export const MAX_PART_KINDS = 16;

/**
 * The most migration steps one part may hand in.
 */
export const MAX_PART_STEPS = 64;

/**
 * The most content types one part may hand in.
 */
export const MAX_PART_TYPES = 8;

/**
 * The longest noun, CSV column or Markdown section a definition may name, in characters.
 */
export const MAX_PART_WORD = 64;

/**
 * The most choices one style field of a definition may declare.
 */
export const MAX_PART_CHOICES = 256;

/**
 * The most CSV columns a definition may write.
 */
export const MAX_PART_COLUMNS = 64;

/**
 * The longest description of a step, in characters.
 */
export const MAX_STEP_DESCRIPTION = 200;

/**
 * The parts already joined in this process, so the same part joined twice (the page's entry and
 * its composition both join it) joins once.
 */
const JOINED_PARTS = new WeakSet<object>();

/**
 * A short, safe form of a name from a part, for a refusal: at most `MAX_PART_WORD` characters,
 * and only a string.
 */
function nameOf(value: unknown): string {
  return typeof value === "string" ? value.slice(0, MAX_PART_WORD) : typeof value;
}

/**
 * Whether a word a definition names is a string of at most `MAX_PART_WORD` characters.
 */
function shortWord(value: unknown): boolean {
  return typeof value === "string" && value.length <= MAX_PART_WORD;
}

/**
 * What is too large in a kind's style declarations, or null: a choice field with more than
 * `MAX_PART_CHOICES` choices.
 */
function oversizedStyle(style: StyleDeclarations): string | null {
  for (const declaration of Object.values(style)) {
    if (typeof declaration !== "object" || declaration === null) return "declares no style";
    const choices: unknown = Reflect.get(declaration, "choices");
    if (choices !== undefined && (!Array.isArray(choices) || choices.length > MAX_PART_CHOICES)) {
      return `declares more than ${MAX_PART_CHOICES} choices for a style`;
    }
  }
  return null;
}

/**
 * What is too large in a kind's definition, or null: its nouns, its CSV columns, its Markdown
 * section and its style declarations, each within the limits above.
 */
function oversizedDefinition(definition: BlockDefinition): string | null {
  const noun = definition.noun;
  if (![noun.bare, noun.indefinite, noun.plural].every(shortWord)) return "has a noun too long";
  const csv = definition.formats.csv;
  if ("columns" in csv) {
    if (csv.columns.length > MAX_PART_COLUMNS) return "writes too many CSV columns";
    if (!csv.columns.every(shortWord)) return "names a CSV column too long";
  }
  const markdown = definition.formats.markdown;
  if ("section" in markdown && !shortWord(markdown.section)) return "names a section too long";
  return oversizedStyle(definition.style);
}

/**
 * Why one definition of a part is refused, or null when it may join: a frozen definition
 * `defineBlock` made, of a kind the plugin's manifest owns, within the sizes, that no other
 * definition holds (the same definition joined again is no refusal).
 */
function definitionProblem(part: ModelPart, definition: BlockDefinition): string | null {
  if (typeof definition !== "object" || definition === null) return "is no definition";
  if (!Object.isFrozen(definition)) return "was not made by defineBlock";
  if (!part.blockKinds.includes(definition.kind)) {
    return `names a kind the ${part.plugin} plugin does not own`;
  }
  const held = blockDefinition(definition.kind);
  if (held !== undefined && held !== definition) return "names a kind another definition holds";
  const oversized = oversizedDefinition(definition);
  if (oversized !== null) return oversized;
  // The checks defineBlock made when the plugin made it, made again on what was handed in; a
  // refusal it throws is the definition's refusal (`guarded`).
  defineBlock(definition);
  return null;
}

/**
 * Why one step of a part is refused, or null when it may join: a step of this plugin from a
 * version its manifest lists, with a description and a function, and none joined before it.
 */
function stepProblem(part: ModelPart, step: PluginStep): string | null {
  if (typeof step !== "object" || step === null) return "is no step";
  if (step.plugin !== part.plugin) return `is not the ${part.plugin} plugin's`;
  if (!Number.isSafeInteger(step.from) || step.from < 1 || step.from >= part.version) {
    return `starts from a version the ${part.plugin} plugin's data is never at`;
  }
  if (typeof step.migrate !== "function") return "has no migration";
  if (typeof step.describe !== "string" || step.describe.length > MAX_STEP_DESCRIPTION) {
    return "has no short description";
  }
  return hasPluginStep(step.plugin, step.from) ? "is a version another step holds" : null;
}

/**
 * The declaration a part makes of its plugin, for the plugins' table of what each package owns,
 * with the versions of the steps that were accepted (each step is checked, and refused, by itself).
 */
export function declarationOfPart(
  part: ModelPart,
  steps: readonly number[] = [],
): PluginDeclaration {
  const types = Array.isArray(part.contentTypes) ? part.contentTypes.map((type) => type?.type) : [];
  return {
    plugin: part.plugin,
    release: part.release,
    version: part.version,
    blockKinds: part.blockKinds,
    contentTypes: types,
    commands: part.commands,
    steps,
  };
}

/**
 * The refusal of a whole part, or null: a declaration the plugins' table accepts (a plugin with a
 * package of its own, a release no older than the one this device ran, kinds, types and commands
 * no other plugin owns), handing lists of at most the limits above.
 */
function partProblem(part: ModelPart, lastRan: LastRan | null): string | null {
  if (!Array.isArray(part.kinds) || part.kinds.length > MAX_PART_KINDS) {
    return `hands in more than ${MAX_PART_KINDS} kinds, or no list`;
  }
  if (!Array.isArray(part.migrations) || part.migrations.length > MAX_PART_STEPS) {
    return `hands in more than ${MAX_PART_STEPS} steps, or no list`;
  }
  const types = part.contentTypes;
  if (types !== undefined && (!Array.isArray(types) || types.length > MAX_PART_TYPES)) {
    return `hands in more than ${MAX_PART_TYPES} content types, or no list`;
  }
  return declarationProblem(declarationOfPart(part), lastRan);
}

/**
 * Checks one part, and answers what may join and what is refused. Joins nothing. `lastRan` is what
 * this device last ran of the part's plugin, when app state knows it, so a downgrade is refused. A
 * definition that throws while it is read is refused by name.
 */
export function checkModelPart(part: ModelPart, lastRan: LastRan | null = null): CheckedPart {
  const plugin = nameOf(part?.plugin);
  // The part as a whole first; a refused part joins nothing, and its kinds, steps and types are
  // each checked only once it may join.
  const manifest = typeof part?.plugin === "string" ? pluginOf(part.plugin) : undefined;
  const whole = manifest === undefined
    ? "names no plugin"
    : guarded(() => partProblem(part, lastRan));
  if (whole !== null || manifest === undefined) {
    const reason = whole ?? "names no plugin";
    const refused: ModelRefusal[] = [{ plugin, what: "part", name: plugin, reason }];
    return { kinds: [], steps: [], contentTypes: [], refused };
  }
  const kinds: BlockDefinition[] = [];
  const steps: PluginStep[] = [];
  const refused: ModelRefusal[] = [];
  for (const definition of part.kinds) {
    const problem = guarded(() => definitionProblem(part, definition));
    if (problem === null) kinds.push(definition);
    else refused.push({ plugin, what: "kind", name: nameOf(definition?.kind), reason: problem });
  }
  for (const step of part.migrations) {
    const problem = guarded(() => stepProblem(part, step));
    const name = `${nameOf(step?.plugin)} from ${String(step?.from).slice(0, MAX_PART_WORD)}`;
    if (problem === null) steps.push(step);
    else refused.push({ plugin, what: "step", name, reason: problem });
  }
  const contentTypes = checkedTypes(manifest.id, part, refused);
  return { kinds, steps, contentTypes, refused };
}

/**
 * The content types of a part that may join, each refusal added to `refused` by name. Two types of
 * one part with one name are refused as a type another holds.
 */
function checkedTypes(
  owner: PluginId,
  part: ModelPart,
  refused: ModelRefusal[],
): readonly ContentTypePart[] {
  const accepted: ContentTypePart[] = [];
  for (const type of part.contentTypes ?? []) {
    const twice = accepted.some((each) => each.type === type?.type);
    // A type's step from a version the plugin's data never reaches is refused with the type.
    const unreached = guarded(() =>
      type.steps.some((step) => step.from >= part.version)
        ? `has a step from a version the ${owner} plugin's data never reaches`
        : null
    );
    const problem = twice
      ? "names a type the part hands in twice"
      : unreached ?? guarded(() => contentTypeProblem(owner, type));
    const name = nameOf(type?.type).slice(0, CONTENT_CAPS.typeName);
    if (problem === null) accepted.push(type);
    else refused.push({ plugin: owner, what: "type", name, reason: problem });
  }
  return accepted;
}

/**
 * A check's answer, or a refusal when reading the part threw (a getter on a hostile part, a
 * definition `defineBlock` refuses).
 */
function guarded(check: () => string | null): string | null {
  try {
    return check();
  } catch (error) {
    return fallbackWhenExpected(
      error,
      "could not be read as a definition",
      ArgumentError,
      TypeError,
    );
  }
}

/**
 * Joins each part into this process's model, in order, and answers what was refused, for the
 * composition to log. A part already joined joins nothing again. Called once by each entry the
 * app composes, before anything reads a block.
 */
export function joinModelParts(
  parts: readonly ModelPart[],
  lastRan: (plugin: string) => LastRan | null = () => null,
): readonly ModelRefusal[] {
  const refused: ModelRefusal[] = [];
  for (const part of parts) {
    if (typeof part !== "object" || part === null || JOINED_PARTS.has(part)) continue;
    const checked = checkModelPart(part, lastRan(String(part.plugin)));
    refused.push(...checked.refused);
    // A part refused whole declares nothing: its kinds stay ones this process does not know.
    if (checked.refused.some((each) => each.what === "part")) continue;
    joinPluginDeclaration(declarationOfPart(part, checked.steps.map((step) => step.from)));
    for (const definition of checked.kinds) joinBlockDefinition(definition);
    for (const step of checked.steps) joinPluginStep(step);
    const owner = pluginOf(part.plugin)?.id;
    if (owner !== undefined) {
      for (const type of checked.contentTypes) joinContentType(owner, type);
    }
    JOINED_PARTS.add(part);
  }
  return refused;
}
