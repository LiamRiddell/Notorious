/**
 * @module
 * The link card and board link commands, by name, against hostile input (0.31.0 S5): every action
 * the two kinds offer is a registered command, the ones that act on a card read one block id and
 * refuse prototype names as keys, look-alike, hidden and direction-override characters, markup and
 * script-shaped text, oversized input and extra fields; the preview command refuses a mode that
 * is not one of the three and an address too long to be one; and no command that can make this
 * device fetch a page is a view or an edit command, so none is a tool an agent is offered.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { createRegistry } from "../module.ts";

const registry = createRegistry();

/**
 * The commands that act on one card by its block id.
 */
const CARD_COMMANDS = [
  "app.board.open_link",
  "app.board.open_link_window",
  "app.board.restore_link",
  "app.board.change_link",
  "app.board.rename_link",
  "app.embed.activate",
];

/**
 * An input the command takes: the card, and the name where the command renames.
 */
function inputFor(name: string, block: unknown): Record<string, unknown> {
  return name === "app.board.rename_link" ? { block, name: "Budget" } : { block };
}

/**
 * Whether `text` is a block id the commands take.
 */
function isBlockId(text: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(text);
}

Deno.test("link commands: every action of the two kinds is a registered command", () => {
  for (
    const name of [
      ...CARD_COMMANDS,
      "app.board.link_board",
      "app.link.follow",
      "app.link.open",
      "app.link.preview",
      "app.link.preview.clear",
      "board.link.convert",
      "board.link.retarget",
    ]
  ) {
    assert(registry.get(name) !== undefined, `${name} is registered`);
  }
});

Deno.test("link commands: a card command reads one block id and nothing else", () => {
  for (const name of CARD_COMMANDS) {
    const command = registry.get(name);
    assert(command !== undefined, name);
    assertEquals(command.input.read(inputFor(name, "b1"), "input"), inputFor(name, "b1"));
    const refused: unknown[] = [
      undefined,
      null,
      "b1",
      [],
      {},
      ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
      ...PROTOTYPE_WORDS.map((word) => ({ ...inputFor(name, "b1"), [word]: 1 })),
      { ...inputFor(name, "b1"), href: "https://example.com/" },
      inputFor(name, ["b1"]),
      inputFor(name, 1),
      inputFor(name, null),
      // A look-alike: a Cyrillic letter in place of a Latin one is no id.
      inputFor(name, "bаr"),
      inputFor(name, "b1‮"),
      inputFor(name, `b1${"x".repeat(64)}`),
      ...TEXT_EDGES.filter((text) => !isBlockId(text)).map((text) => inputFor(name, text)),
    ];
    for (const input of refused) {
      assertThrows(
        () => command.input.read(input, "input"),
        Error,
        undefined,
        `${name}: ${String(JSON.stringify(input)).slice(0, 80)}`,
      );
    }
  }
});

Deno.test("link commands: renaming a linked board refuses a name over 200 characters", () => {
  const command = registry.get("app.board.rename_link");
  assert(command !== undefined);
  assertEquals(
    command.input.read({ block: "b1", name: "x".repeat(200) }, "input"),
    { block: "b1", name: "x".repeat(200) },
  );
  assertThrows(() => command.input.read({ block: "b1", name: "x".repeat(201) }, "input"));
  assertThrows(() => command.input.read({ block: "b1", name: 7 }, "input"));
});

Deno.test("link commands: the preview command refuses a mode that is not one of three and an oversized address", () => {
  // The three modes are read as they are; any other word, a prototype name or markup is refused.
  const command = registry.get("app.link.preview");
  assert(command !== undefined);
  for (const mode of ["cached", "auto", "refresh"]) {
    assertEquals(
      command.input.read({ href: "https://example.com/", mode }, "input"),
      { href: "https://example.com/", mode },
    );
  }
  const modes: unknown[] = [
    undefined,
    null,
    "",
    "Refresh",
    "AUTO",
    "refresh ",
    "fetch",
    ["refresh"],
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
  ];
  for (const mode of modes) {
    assertThrows(
      () => command.input.read({ href: "https://example.com/", mode }, "input"),
      Error,
      undefined,
      `mode ${String(JSON.stringify(mode)).slice(0, 40)}`,
    );
  }
  assertThrows(() => command.input.read({ mode: "cached" }, "input"));
  assertThrows(() =>
    command.input.read(
      { href: `https://example.com/${"a".repeat(100_000)}`, mode: "cached" },
      "input",
    )
  );
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() =>
      command.input.read({ href: "https://example.com/", mode: "cached", [word]: 1 }, "input")
    );
  }
});

Deno.test("link commands: no command that can make a device fetch a page is a tool an agent is offered", () => {
  // The preview command is the one that reads (and in `auto` and `refresh` fetches) a page; it
  // is an app command, which the gateway never offers (ADR-0051, ADR-0433). The Load preview and
  // Refresh preview presses call the window's store, never a command.
  const preview = registry.get("app.link.preview");
  assert(preview !== undefined);
  assertEquals(preview.kind, "app");
  for (const command of registry.list()) {
    if (command.kind === "app" || command.kind === "view") continue;
    // Any command an agent may run takes no `mode` that asks for a fetch.
    const text = JSON.stringify(command.input.json);
    assert(
      !/"mode"[^}]*"(?:auto|refresh)"/.test(text),
      `${command.name} must not take a fetching preview mode`,
    );
    assert(
      !/preview/i.test(command.name),
      `${command.name} is a preview command an agent could run`,
    );
  }
  // The commands that follow or open a link are the person's: they open a browser, never read a page.
  for (const name of ["app.link.follow", "app.link.open"]) {
    assert(["app", "view"].includes(registry.get(name)?.kind ?? ""), name);
  }
});
