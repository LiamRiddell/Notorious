/**
 * @module
 * What an agent is told it can add (#3980). `board.block.add` names every kind of block in its
 * description and in the `kind` list of its schema, but a build has some plugins off (diagrams and
 * tables in the alpha), and an add of such a kind is refused. An agent that reads the tool plans
 * its drawing with what it was offered, so the tool list is made for the kinds that are on: the
 * kind is left out of the list, its sentences out of the description, and its own field out of
 * the block. The refusal stays as the check; this only stops the offer that would be refused.
 */
import { BLOCK_KINDS } from "@notorious/protocol";
import { blockAddDescription } from "./blockAddDescription.ts";
import { type Command, type CommandRegistry } from "./registry.ts";
import { type JsonSchema } from "./schema.ts";

/**
 * The command whose offer is made for the kinds that are on.
 */
const ADD_COMMAND = "board.block.add";

/**
 * The fields of a new block that only one kind takes, so they go with the kind.
 */
const FIELD_OF_KIND: Readonly<Record<string, string>> = Object.freeze({ table: "table" });

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The kinds the registry would refuse to add, because their plugins are off: those for which an
 * add of a bare block of the kind is refused by the registry's own check, in the protocol's order.
 */
export function unavailableKinds(registry: CommandRegistry): ReadonlySet<string> {
  return new Set(
    BLOCK_KINDS.filter((kind) => registry.refusal(ADD_COMMAND, { block: { kind } }) !== null),
  );
}

/**
 * How many block kinds a list of choices names before it is taken for the list of kinds: a list
 * that shares one or two words with it (a content type called "table") is another list.
 */
const KIND_LIST_SIZE = 10;

/**
 * The block kinds, for telling a list of them from another list.
 */
const BLOCK_KIND_SET: ReadonlySet<string> = new Set(BLOCK_KINDS);

/**
 * What one trimming of a schema did: the schema, and whether anything was taken out.
 */
interface Trimmed {
  readonly schema: unknown;
  readonly changed: boolean;
}

/**
 * `schema` with `kinds` taken out of every list of the block kinds, and each field only one of
 * them takes taken out of every new block's fields. Nothing else changes, and the schema is not
 * touched.
 */
function without(schema: unknown, kinds: ReadonlySet<string>): Trimmed {
  if (Array.isArray(schema)) {
    const items = schema.map((item) => without(item, kinds));
    return {
      schema: items.map((item) => item.schema),
      changed: items.some((item) => item.changed),
    };
  }
  if (!isRecord(schema)) return { schema, changed: false };
  const copy: Record<string, unknown> = {};
  let changed = false;
  for (const [key, value] of Object.entries(schema)) {
    const trimmed = trimmedEntry(key, value, kinds);
    copy[key] = trimmed.schema;
    changed ||= trimmed.changed;
  }
  return { schema: copy, changed };
}

/**
 * One entry of a schema object, trimmed: a list of choices that is the list of kinds, the
 * properties of a new block, or any other value, searched.
 */
function trimmedEntry(key: string, value: unknown, kinds: ReadonlySet<string>): Trimmed {
  if (key === "enum" && Array.isArray(value)) {
    const named = value.filter((choice) =>
      typeof choice === "string" && BLOCK_KIND_SET.has(choice)
    );
    if (named.length < KIND_LIST_SIZE) return { schema: value, changed: false };
    const left = value.filter((choice) => typeof choice !== "string" || !kinds.has(choice));
    return { schema: left, changed: left.length !== value.length };
  }
  if (key === "properties" && isRecord(value)) {
    const fields = leaveFields(value, kinds);
    const trimmed = without(fields, kinds);
    const dropped = Object.keys(fields).length !== Object.keys(value).length;
    return { schema: trimmed.schema, changed: trimmed.changed || dropped };
  }
  return without(value, kinds);
}

/**
 * The fields of an object's properties without those only a left out kind takes.
 */
function leaveFields(
  properties: Record<string, unknown>,
  kinds: ReadonlySet<string>,
): Record<string, unknown> {
  const left = new Set(
    [...kinds].flatMap((kind) => Object.hasOwn(FIELD_OF_KIND, kind) ? [FIELD_OF_KIND[kind]] : []),
  );
  // Only a new block's own fields go: a block is the object that has both an id and a kind.
  const isBlock = "kind" in properties && "id" in properties;
  return Object.fromEntries(
    Object.entries(properties).filter(([name]) => !isBlock || !left.has(name)),
  );
}

/**
 * What a command is offered with: its words and its input schema.
 */
interface Offer {
  readonly description: string;
  readonly input: JsonSchema;
}

/**
 * The trimmed schemas made already, by the command's own schema and then the kinds left out, so a
 * tool list asked for again does not walk every schema again.
 */
const TRIMMED = new WeakMap<object, Map<string, JsonSchema>>();

/**
 * A command's input schema with the kinds in `unavailable` taken out of its lists of kinds, or the
 * schema itself when it names none of them.
 */
function trimmedInput(command: Command, unavailable: ReadonlySet<string>): JsonSchema {
  const original = command.input.json;
  const key = [...unavailable].join(",");
  const kept = TRIMMED.get(original) ?? new Map<string, JsonSchema>();
  const found = kept.get(key);
  if (found !== undefined) return found;
  const trimmed = without(original, unavailable);
  const made = trimmed.changed && isRecord(trimmed.schema) ? trimmed.schema : original;
  kept.set(key, made);
  TRIMMED.set(original, kept);
  return made;
}

/**
 * A command as an agent is offered it by `registry`: for `board.block.add`, the kinds the registry
 * cannot add left out of its list of kinds, its description and its fields.
 */
export function offeredCommand(command: Command, registry: CommandRegistry): Offer {
  return offeredWithout(command, unavailableKinds(registry));
}

/**
 * A command as an agent is offered it: `board.block.add` with the kinds in `unavailable` left out
 * of its list of kinds, its description and its fields. Every other command, and the add with none
 * left out, is as it is: a list of kinds a read or a filter names is about blocks already on a
 * board, which may be of a kind that is off here.
 */
export function offeredWithout(command: Command, unavailable: ReadonlySet<string>): Offer {
  if (unavailable.size === 0 || command.name !== ADD_COMMAND) {
    return { description: command.description, input: command.input.json };
  }
  return {
    description: blockAddDescription(unavailable),
    input: trimmedInput(command, unavailable),
  };
}

/**
 * `command` as an agent that writes scripts is offered it with `unavailable` left out (#3980): the command
 * itself, or while some kinds are off a copy whose description and input schema leave them out,
 * which the generated types, the search and the describe are made from. Only the words and the
 * schema a script is typed by change; the copy reads and plans as the command does, so a script
 * that still adds an off kind is refused by the registry as before.
 */
export function offeredAsCommand(command: Command, unavailable: ReadonlySet<string>): Command {
  const offer = offeredWithout(command, unavailable);
  if (offer.description === command.description && offer.input === command.input.json) {
    return command;
  }
  return {
    ...command,
    description: offer.description,
    input: { ...command.input, json: offer.input },
  };
}
