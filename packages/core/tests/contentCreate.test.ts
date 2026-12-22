/**
 * A person's run makes the new content a command asks for (#1668, ADR-0477): a command that
 * declares `contentCreate` and whose input asks for it is swapped for its block's add and pointer,
 * the document made first from the command's first content and vouched for in the run's grants.
 * Refused by name, with nothing made: a plugin that is off, a command that cannot make its content
 * from the input, and more contents than a run may vouch for. A command whose input does not ask,
 * does not read, or that declares no route passes untouched, and so does a run that holds none.
 */
import { assert, assertEquals } from "@std/assert";
import { joinContentType } from "@notorious/model";
import {
  boolean,
  type Command,
  CommandError,
  type EditCommand,
  object,
  optional,
  text,
} from "@notorious/commands";
import { MAX_POINTER_GRANTS } from "@notorious/protocol/contentPointer";
import type { CommandCall } from "@notorious/protocol";
import { FIXTURE_ROWS } from "#content-fixtures";
import { PROTOTYPE_WORDS } from "#test-kit";
import { LimitExceededError } from "@notorious/validation/errors";
import { type CreateContentParts, resolveCreatedContent } from "../src/contentCreate.ts";

joinContentType("tables", FIXTURE_ROWS);

const HERE = "01JB8Q00000000000000000CC1";

/**
 * What the fakes were asked to make.
 */
interface Made {
  readonly types: string[];
  readonly json: string[];
  readonly names: string[];
  readonly entries: number[];
}

/**
 * Parts over fakes: a document made answers `NEW<n>` padded to an id.
 */
function fakes(options: { enabled?: boolean; fail?: unknown } = {}) {
  const made: Made = { types: [], json: [], names: [], entries: [] };
  const parts: CreateContentParts = {
    enabled: () => options.enabled ?? true,
    create: (_board, type, _version, json, entries, name) => {
      if (options.fail !== undefined) return Promise.reject(options.fail);
      made.types.push(type);
      made.json.push(json);
      made.names.push(name);
      made.entries.push(entries);
      return Promise.resolve({
        asset: `01JB8Q6Z3V4K5M6N7P8Q9R0S${made.types.length}`.padEnd(26, "A"),
        type,
      });
    },
  };
  return { parts, made };
}

/**
 * A command that makes a block with a new document when its input says `dataset`.
 */
const ADD: EditCommand<{ id: string; dataset?: boolean | undefined }> = {
  kind: "edit",
  name: "board.table.add",
  title: "Add a table",
  description: "A table",
  effect: "write",
  input: object({ id: text({ max: 64 }), dataset: optional(boolean()) }),
  plan: () => [],
  contentCreate: {
    type: FIXTURE_ROWS.type,
    when: (input) => input.dataset === true,
    make: (input) => {
      if (input.id === "refused") throw new CommandError("invalid", "the table cannot be made");
      if (input.id === "huge") throw new CommandError("too_large", "the table is too large");
      return {
        block: { id: input.id, kind: "table", x: 0, y: 0, w: 400, h: 200 },
        name: `Table ${input.id}`,
        value: { columns: { "c1.name": "Name" }, rows: [{ key: "0-a", value: {} }], cells: {} },
      };
    },
  },
};

/**
 * A command with no route.
 */
const PLAIN: Command = {
  kind: "edit",
  name: "board.block.add",
  title: "Add",
  description: "Adds",
  effect: "write",
  input: object({}),
  plan: () => [],
};

const BLOCK_ADD: CommandCall = { command: "board.block.add", input: {} };

const lookup = (name: string): Command | undefined =>
  name === ADD.name ? ADD : name === PLAIN.name ? PLAIN : undefined;

/**
 * A call of the table command.
 */
function add(id: string, dataset: boolean | undefined = true): CommandCall {
  return {
    command: "board.table.add",
    input: { id, ...(dataset === undefined ? {} : { dataset }) },
  };
}

Deno.test("created content: a call that asks is swapped for the block's add and pointer, vouched for", async () => {
  const { parts, made } = fakes();
  const result = await resolveCreatedContent(parts, lookup, HERE, [add("t1")], []);
  assert(result.ok);
  assertEquals(result.commands.map((call) => call.command), [
    "board.block.add",
    "board.block.point",
  ]);
  assertEquals(Object(result.commands[0]?.input).block.id, "t1");
  const asset = Object(result.commands[1]?.input).asset;
  assertEquals(result.grants, [{ asset, type: FIXTURE_ROWS.type }]);
  assertEquals(made.names, ["Table t1"]);
  assertEquals(made.entries, [2]);
  assertEquals(JSON.parse(made.json[0] ?? "null").columns, { "c1.name": "Name" });
});

Deno.test("created content: calls that do not ask pass untouched, in order, with the run's grants", async () => {
  const { parts, made } = fakes();
  const grants = [{ asset: "01JB8Q6Z3V4K5M6N7P8Q9R0S1Q", type: "dataset" }];
  const plain: CommandCall[] = [
    BLOCK_ADD,
    add("t1", false),
    { command: "board.table.add", input: { id: "t2" } },
    { command: "board.table.add", input: "not an input" },
    { command: "board.table.add", input: null },
    { command: "board.nothing", input: {} },
  ];
  const result = await resolveCreatedContent(parts, lookup, HERE, plain, grants);
  assert(result.ok);
  assertEquals(result.commands, plain);
  assertEquals(result.grants, grants);
  assertEquals(made.types, []);
  // Between two untouched calls, the one that asks is swapped in place.
  const mixed = await resolveCreatedContent(
    parts,
    lookup,
    HERE,
    [BLOCK_ADD, add("t3"), add("t4", false)],
    [],
  );
  assert(mixed.ok);
  assertEquals(mixed.commands.map((call) => call.command), [
    "board.block.add",
    "board.block.add",
    "board.block.point",
    "board.table.add",
  ]);
});

Deno.test("created content: a plugin that is off, or content the command cannot make, is refused with nothing made", async () => {
  const off = fakes({ enabled: false });
  const refusedOff = await resolveCreatedContent(off.parts, lookup, HERE, [add("t1")], []);
  assertEquals(refusedOff.ok ? "" : refusedOff.code, "not_allowed");
  const { parts, made } = fakes();
  const refused = await resolveCreatedContent(parts, lookup, HERE, [add("refused")], []);
  assertEquals(refused.ok ? "" : [refused.code, refused.message], [
    "invalid",
    "the table cannot be made",
  ]);
  const huge = await resolveCreatedContent(parts, lookup, HERE, [add("huge")], []);
  assertEquals(huge.ok ? "" : huge.code, "too_large");
  assertEquals(made.types, []);
});

Deno.test("created content: a vault that will not make the document refuses the run by name", async () => {
  const limit = new LimitExceededError({
    message: "a dataset is too large",
    context: { limit: 1 },
  });
  const { parts } = fakes({ fail: limit });
  const result = await resolveCreatedContent(parts, lookup, HERE, [add("t1")], []);
  assert(!result.ok);
  assertEquals(result.code, "invalid");
  // Anything that is not a typed refusal is a fault and is thrown, never answered as a refusal.
  const broken = fakes({ fail: new TypeError("the thread is gone") });
  let thrown: unknown = null;
  try {
    await resolveCreatedContent(broken.parts, lookup, HERE, [add("t1")], []);
  } catch (error) {
    thrown = error;
  }
  assert(thrown instanceof TypeError);
});

Deno.test("created content: a run holds at most as many contents as it may vouch for, and hostile ids are plain ids", async () => {
  const { parts, made } = fakes();
  const grants = Array.from({ length: MAX_POINTER_GRANTS }, (_, at) => ({
    asset: `01JB8Q6Z3V4K5M6N7P8Q9R0${String(at).padStart(3, "0")}`,
    type: "dataset",
  }));
  const full = await resolveCreatedContent(parts, lookup, HERE, [add("t1")], grants);
  assertEquals(full.ok ? "" : full.code, "too_large");
  assertEquals(made.types, []);
  for (const word of PROTOTYPE_WORDS) {
    const result = await resolveCreatedContent(parts, lookup, HERE, [add(word)], []);
    assert(result.ok);
    assertEquals(Object(result.commands[0]?.input).block.id, word);
  }
});
