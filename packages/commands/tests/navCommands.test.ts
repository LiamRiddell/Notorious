/**
 * @module
 * The navigation commands (ADR-0278): `app.nav.go`, `app.nav.switch`, `app.nav.open`,
 * `app.nav.new_board`, `app.nav.new_project`, `app.nav.new_vault`, `app.nav.open_vault` and
 * `app.nav.new_window` (#1380) are registered view commands (the person's own screen, so no agent
 * is offered them), their keys are in the key map without clashing, and their
 * inputs are read by name: a level that is not one, an id too long, a column that is not a
 * column, prototype words and script-shaped text are refused, never thrown as raw errors.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  InputError,
  MAX_NAV_QUERY,
  NAV_COLUMNS,
  NAV_GO_INPUT,
  NAV_LEVELS,
  NAV_NEW_WINDOW_INPUT,
  NAV_OPEN_INPUT,
  NAV_SWITCH_INPUT,
  VIEW_COMMANDS,
} from "../module.ts";

const NAMES = [
  "app.nav.go",
  "app.nav.switch",
  "app.nav.open",
  "app.nav.panel",
  "app.nav.new_board",
  "app.nav.new_project",
  "app.nav.new_vault",
  "app.nav.open_vault",
  "app.nav.new_window",
];

Deno.test("nav commands: are registered view commands, each once", () => {
  for (const name of NAMES) {
    const found = VIEW_COMMANDS.filter((command) => command.name === name);
    assertEquals(found.length, 1, name);
    assertEquals(found[0]?.kind, "view", `${name} changes only the person's screen`);
  }
  assertEquals(VIEW_COMMANDS.find((command) => command.name === "app.nav.go")?.input, NAV_GO_INPUT);
});

Deno.test("nav commands: their keys are the documented ones", () => {
  const keys = (name: string) =>
    VIEW_COMMANDS.find((command) => command.name === name)?.keys?.map((binding) => binding.keys);
  assertEquals(keys("app.nav.open"), ["Ctrl+O"]);
  assertEquals(keys("app.nav.panel"), ["Ctrl+Shift+B"]);
  assertEquals(keys("app.nav.go"), ["Ctrl+1"]);
  assertEquals(keys("app.nav.new_board"), ["Ctrl+T"]);
  assertEquals(keys("app.nav.new_project"), ["Ctrl+Shift+P"]);
  assertEquals(keys("app.nav.new_window"), ["Ctrl+Shift+N"]);
  assertEquals(keys("app.nav.new_vault"), undefined, "the spec gives New vault no key");
  assertEquals(keys("app.nav.open_vault"), undefined, "Ctrl+O is the Go to panel's");
  assertEquals(keys("app.nav.switch"), undefined);
  const go = VIEW_COMMANDS.find((command) => command.name === "app.nav.go");
  assertEquals(go?.keys?.[0]?.input, { level: "vault" }, "Ctrl+1 is Home");
});

Deno.test("nav commands: the inputs read levels, ids, columns and a search", () => {
  for (const level of NAV_LEVELS) assertEquals(NAV_GO_INPUT.read({ level }, "input").level, level);
  assertEquals(NAV_SWITCH_INPUT.read({ kind: "board", id: "3@1" }, "input"), {
    kind: "board",
    id: "3@1",
  });
  assertEquals(NAV_OPEN_INPUT.read({}, "input"), {});
  for (const column of NAV_COLUMNS) {
    assertEquals(NAV_OPEN_INPUT.read({ column, query: "trip" }, "input").column, column);
  }
  assertEquals(
    NAV_OPEN_INPUT.read({ query: "x".repeat(MAX_NAV_QUERY) }, "input").query?.length,
    MAX_NAV_QUERY,
  );
});

Deno.test("nav commands: New window reads a vault id from the recent list, or none", () => {
  assertEquals(NAV_NEW_WINDOW_INPUT.read({}, "input"), {});
  const vault = "01J8ZQ4T6M2X5R7N9B3C1D0EFG";
  assertEquals(NAV_NEW_WINDOW_INPUT.read({ vault }, "input"), { vault });
});

Deno.test("nav commands: input that is not one is refused by name", () => {
  // Each pair is a schema and an input it refuses: missing, wrong kind, too long, extra.
  const refused: [
    | typeof NAV_GO_INPUT
    | typeof NAV_SWITCH_INPUT
    | typeof NAV_OPEN_INPUT
    | typeof NAV_NEW_WINDOW_INPUT,
    unknown,
  ][] = [
    [NAV_GO_INPUT, {}],
    [NAV_GO_INPUT, { level: "folder" }],
    [NAV_GO_INPUT, { level: "Vault" }],
    [NAV_GO_INPUT, { level: 1 }],
    [NAV_GO_INPUT, { level: "vault", extra: true }],
    [NAV_GO_INPUT, null],
    [NAV_GO_INPUT, []],
    [NAV_SWITCH_INPUT, { kind: "board" }],
    [NAV_SWITCH_INPUT, { id: "3@1" }],
    [NAV_SWITCH_INPUT, { kind: "board", id: "x".repeat(33) }],
    [NAV_SWITCH_INPUT, { kind: "board", id: 3 }],
    [NAV_SWITCH_INPUT, { kind: "tab", id: "3@1" }],
    [NAV_OPEN_INPUT, { column: "boards-and-more" }],
    [NAV_OPEN_INPUT, { column: "project" }],
    [NAV_OPEN_INPUT, { query: "x".repeat(MAX_NAV_QUERY + 1) }],
    [NAV_OPEN_INPUT, { query: 5 }],
    [NAV_OPEN_INPUT, "trip"],
    [NAV_NEW_WINDOW_INPUT, { vault: "" }],
    [NAV_NEW_WINDOW_INPUT, { vault: "01J8ZQ4T6M2X5R7N9B3C1D0E" }],
    [NAV_NEW_WINDOW_INPUT, { vault: "01J8ZQ4T6M2X5R7N9B3C1D0EFGH" }],
    [NAV_NEW_WINDOW_INPUT, { vault: "01j8zq4t6m2x5r7n9b3c1d0efg" }],
    [NAV_NEW_WINDOW_INPUT, { vault: "01J8ZQ4T6M2X5R7N9B3C1D0EFI" }],
    // A Cyrillic capital that looks like the Latin B.
    [NAV_NEW_WINDOW_INPUT, { vault: "01J8ZQ4T6M2X5R7N9B3C1D0EF\u0412" }],
    [NAV_NEW_WINDOW_INPUT, { vault: 26 }],
    [NAV_NEW_WINDOW_INPUT, { vault: "01J8ZQ4T6M2X5R7N9B3C1D0EFG", extra: true }],
  ];
  for (const [schema, input] of refused) {
    assertThrows(() => schema.read(input, "input"), InputError, undefined, JSON.stringify(input));
  }
});

Deno.test("nav commands: prototype words and script-shaped text are values or refusals, never raw errors", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      for (
        const [schema, input] of [
          [NAV_GO_INPUT, { level: word }],
          [NAV_SWITCH_INPUT, { kind: word, id: word }],
          [NAV_SWITCH_INPUT, { kind: "board", id: word }],
          [NAV_OPEN_INPUT, { column: word, query: word }],
          [NAV_OPEN_INPUT, { [word]: 1 }],
          [NAV_NEW_WINDOW_INPUT, { vault: word }],
        ] as const
      ) {
        try {
          schema.read(JSON.parse(JSON.stringify(input)), "input");
        } catch (error) {
          assert(error instanceof InputError, `${word}: ${error}`);
        }
      }
    }
  });
});
