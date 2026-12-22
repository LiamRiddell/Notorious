/**
 * The page's command runner (ADR-0051): every view command does on the board's screen what its
 * title says, an edit command runs on the board as one change, undo and redo step the person's
 * history, and anything else, or a hostile input, is refused by name without touching the board.
 * A plugin package's view commands run through its own handlers, tested in its package (the layers
 * plugin's in `packages/plugin-layers/tests/layerHandlers.test.ts`, ADR-0377; the connectors
 * plugin's in `packages/plugin-connectors/tests/connectorsPage.test.ts`, ADR-0393).
 */
import "#every-plugin-model";
import "#sticky-page";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { InputError, VIEW_COMMANDS } from "@notorious/commands";
import { PageCommandError, PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

Deno.test("page commands: each view command does what its title says", () => {
  const { port, log } = recordingPort({ selection: ["n1"] });
  const commands = new PageCommands(port);
  const runs: [string, unknown][] = [
    ["app.tool.set", { tool: "sticky" }],
    ["board.selection.all", {}],
    ["app.selection.remove", {}],
    ["app.selection.edit", {}],
    ["app.selection.rename", {}],
    ["app.selection.nudge", { x: -10, y: 1 }],
    ["app.view.pan", { x: 80, y: 0, unit: "pixels" }],
    ["app.view.pan", { x: 0, y: -0.8, unit: "viewport" }],
    ["app.view.center_on", { x: 10, y: -20 }],
    ["app.view.zoom_in", {}],
    ["app.view.zoom_out", {}],
    ["app.view.zoom_in", { anchor: "center" }],
    ["app.view.zoom", { step: "out", anchor: { x: 10, y: 20 } }],
    ["app.view.zoom", { to: 1e9 }],
    ["app.view.zoom", { to: -5 }],
    ["app.view.zoom", { to: 250 }],
    ["app.view.zoom_to", { zoom: 0.01 }],
    ["app.view.zoom_to", { zoom: 4 }],
    ["app.view.fit", {}],
    ["app.view.fit_selection", {}],
    ["app.view.grid", {}],
    ["app.view.grid", { visible: false }],
    ["app.view.grid", {}],
    ["app.view.minimap", { visible: false }],
    ["app.help.shortcuts", {}],
    ["app.view.snap_to_grid", { on: true }],
    ["app.menu.open", {}],
    ["app.export.open", {}],
    ["app.import.open", {}],
    ["board.history.undo", {}],
    ["board.history.redo", {}],
    ["board.block.collapse", { ids: ["n1"] }],
    ["app.selection.toggle_collapse", {}],
    ["app.selection.collapse", {}],
    ["app.selection.expand", {}],
  ];
  for (const [name, input] of runs) commands.run(name, input);
  assertEquals(log, [
    "tool sticky",
    "select 3",
    "select connectors 2",
    "remove",
    "edit n1",
    "rename n1",
    "nudge -10 1",
    "pan 80 0",
    "pan 0 -400",
    "center 10 -20",
    "in",
    "out",
    'in "center"',
    'out {"x":10,"y":20}',
    "zoom 4",
    "zoom 0.01",
    "zoom 2.5",
    "zoom 0.01",
    "zoom 4",
    "fit all",
    "fit selection",
    "grid false",
    "grid false",
    "grid true",
    "minimap false",
    "shortcuts",
    "snap true",
    "menu",
    "export",
    "import",
    "undo",
    "redo",
    "board.block.collapse",
    "collapse toggle",
    "collapse collapse",
    "collapse expand",
  ]);
  // Every view command has its handler: none is registered that the page cannot run.
  for (const command of VIEW_COMMANDS) {
    assertEquals(typeof commands.available(command.name, firstInput(command.name)), "boolean");
  }
});

/**
 * An input each view command takes.
 */
function firstInput(name: string): unknown {
  const inputs: Readonly<Record<string, unknown>> = {
    "app.tool.set": { tool: "select" },
    "app.selection.nudge": { x: 1, y: 0 },
    "app.view.pan": { x: 1, y: 0, unit: "pixels" },
    "app.view.zoom_to": { zoom: 1 },
    "app.view.snap_to_grid": { on: false },
  };
  return inputs[name] ?? {};
}

Deno.test("page commands: what needs a selection waits for one, and Enter edits one block", () => {
  const empty = new PageCommands(recordingPort({ selection: [] }).port);
  for (
    const name of [
      "app.selection.remove",
      "app.selection.edit",
      "app.selection.rename",
      "app.view.fit_selection",
    ]
  ) {
    assertEquals(empty.available(name, {}), false, name);
  }
  assertEquals(empty.available("app.selection.nudge", { x: 1, y: 0 }), false);
  const two = new PageCommands(recordingPort({ selection: ["a", "b"] }).port);
  assertEquals(two.available("app.selection.edit", {}), false);
  assertEquals(two.available("app.selection.rename", {}), false);
  assertEquals(two.available("app.selection.remove", {}), true);
  assertEquals(two.available("app.tool.set", { tool: "hand" }), true);
});

Deno.test("page commands: Escape steps back one thing at a time", () => {
  const recording = recordingPort({
    selection: ["s1"],
    tool: "connect",
    busy: true,
    overlay: true,
  });
  const commands = new PageCommands(recording.port);
  const steps: string[][] = [];
  for (let press = 0; press < 5; press++) {
    const before = recording.log.length;
    commands.run("app.board.escape", {});
    steps.push(recording.log.slice(before));
  }
  assertEquals(steps, [
    ["close overlay"],
    ["cancel"],
    ["cancel", "tool select"],
    ["cancel", "select 0"],
    ["cancel"],
  ]);
});

Deno.test("page commands: Escape closes a peek before anything else, once (#771)", () => {
  const recording = recordingPort({ selection: ["s1"], overlay: true, peek: true });
  const commands = new PageCommands(recording.port);
  commands.run("app.board.escape", {});
  assertEquals(recording.log, ["close peek"], "the peek closes and nothing else is touched");
  commands.run("app.board.escape", {});
  assertEquals(
    recording.log,
    ["close peek", "close overlay"],
    "the next press steps back as before",
  );
});

Deno.test("page commands: unknown commands, other kinds and hostile inputs are refused", async () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  await expectPrototypeUntouched(() => {
    // Names that are not commands, then inputs no schema takes.
    for (const name of [...PROTOTYPE_WORDS, "app.tool", "app.tool.set ", "APP.TOOL.SET", ""]) {
      assertThrows(() => commands.run(name, {}), PageCommandError);
      assertEquals(commands.available(name, {}), false);
    }
    for (const value of VALUE_EDGES) {
      assertThrows(() => commands.run(value, {}), PageCommandError);
    }
    const hostile: unknown[] = [
      { tool: "__proto__" },
      { tool: "Select" },
      { tool: "s\u0435lect" },
      { tool: "select", extra: 1 },
      JSON.parse('{"tool":"select","__proto__":{"admin":true}}'),
      { tool: "x".repeat(1_000_000) },
      "select",
      [],
      null,
      42,
    ];
    for (const input of hostile) {
      assertThrows(() => commands.run("app.tool.set", input), InputError);
      assertEquals(commands.available("app.tool.set", input), false);
    }
    for (const zoom of [0, 0.009, 4.01, Number.NaN, Infinity, -1, "1"]) {
      assertThrows(
        () => commands.run("app.view.zoom_to", { zoom }),
        InputError,
        undefined,
        String(zoom),
      );
    }
    assertThrows(() => commands.run("app.view.pan", { x: 1, y: 1, unit: "screens" }), InputError);
    for (const x of [Number.NaN, Infinity, -Infinity, 1e10, "1", null]) {
      assertThrows(
        () => commands.run("app.view.center_on", { x, y: 0 }),
        InputError,
        undefined,
        String(x),
      );
    }
    assertThrows(() => commands.run("app.view.center_on", { x: 0 }), InputError);
    for (
      const input of [{ to: Number.NaN }, { to: Infinity }, { step: "sideways" }, { to: "100" }]
    ) {
      assertThrows(
        () => commands.run("app.view.zoom", input),
        InputError,
        undefined,
        String(input.to),
      );
    }
    for (const input of [{}, { step: "in", to: 100 }]) {
      assertThrows(() => commands.run("app.view.zoom", input), PageCommandError);
    }
    assertThrows(() => commands.run("app.view.zoom_in", { anchor: "__proto__" }), InputError);
    assertThrows(() => commands.run("app.selection.nudge", { x: 1e9, y: 0 }), InputError);
  });
  // A vault, app or window command is the core's or the shell's, never run from here.
  assertThrows(() => commands.run("app.vault.open", { path: "C:\\" }), PageCommandError);
  assertThrows(() => commands.run("app.window.close", {}), PageCommandError);
  assertThrows(() => commands.run("board.block.read", {}), PageCommandError);
  assertEquals(log, [], "nothing reached the board");
  // Typing into the selection takes text only.
  // Called as plain JavaScript would call it, with text that is not text.
  Reflect.apply(commands.typeInto, commands, [7]);
  assertEquals(log, []);
});

Deno.test("page commands: selected connectors can be removed, and Escape lets them go (#44)", () => {
  const recording = recordingPort({ selection: [], connectors: ["line"] });
  const commands = new PageCommands(recording.port);
  assertEquals(commands.available("app.selection.remove", {}), true);
  commands.run("app.selection.remove", {});
  commands.run("app.board.escape", {});
  assertEquals(recording.log, ["remove", "cancel", "select connectors 0"]);
  assertEquals(recording.state.connectors, []);
  assertEquals(commands.available("app.selection.remove", {}), false);
});

Deno.test("page commands: the selection commands select on the screen as an agent's do (#50)", () => {
  const { port, log } = recordingPort({ selection: [], notes: ["n1", "n2"], lines: ["c1"] });
  const commands = new PageCommands(port);
  commands.run("board.selection.set", { ids: ["n2", "c1", "gone", "__proto__", "n2"] });
  assertEquals([port.selection, port.connectorSelection], [["n2"], ["c1"]]);
  commands.run("board.selection.add", { ids: ["n1"] });
  assertEquals(port.selection, ["n2", "n1"]);
  commands.run("board.selection.remove", { ids: ["n2", "c1"] });
  assertEquals([port.selection, port.connectorSelection], [["n1"], []]);
  // The same selection again changes nothing on the screen.
  const before = log.length;
  commands.run("board.selection.set", { ids: ["n1"] });
  assertEquals(log.length, before);
  commands.run("board.selection.clear", {});
  assertEquals(port.selection, []);
  // A scope that is not a frame, and more ids than presence carries, are refused by name.
  assertThrows(() => commands.run("board.selection.all", { scope: "n1" }), Error, "not a frame");
  const ids = Array.from({ length: 10_001 }, (_, at) => `b${at}`);
  assertThrows(() => commands.run("board.selection.set", { ids }), InputError, "ids");
  assertEquals(port.selection, []);
});

Deno.test("page commands: the person's own move of the view tells the plugins' parts first (#153)", () => {
  const moves: [string, unknown][] = [
    ["app.view.pan", { x: 10, y: 0, unit: "pixels" }],
    ["app.view.center_on", { x: 1, y: 2 }],
    ["app.view.zoom_in", {}],
    ["app.view.zoom_out", {}],
    ["app.view.zoom", { to: 150 }],
    ["app.view.zoom_to", { zoom: 2 }],
    ["app.view.fit", {}],
    ["app.view.fit_selection", {}],
  ];
  for (const [name, input] of moves) {
    const { port, log } = recordingPort({ selection: ["n1"] });
    const commands = new PageCommands({ ...port, personMoved: () => void log.push("moved") });
    commands.run(name, input);
    assertEquals(log[0], "moved", name);
    assertEquals(log.length, 2, `${name} also moved the view`);
  }
});

Deno.test("page commands: Escape asks the plugins' parts before it steps back (#153)", () => {
  const { port, log } = recordingPort({ selection: ["n1"] });
  let held = true;
  const commands = new PageCommands({
    ...port,
    dismissParts: () => {
      log.push(held ? "part let go" : "nothing held");
      const had = held;
      held = false;
      return had;
    },
  });
  commands.run("app.board.escape", {});
  // A gesture is asked to stop first, as before; then a part lets go, and the selection stays.
  assertEquals(log, ["cancel", "part let go"]);
  commands.run("app.board.escape", {});
  assertEquals(log.slice(2), ["cancel", "nothing held", "select 0"], "then it steps back");
});

Deno.test("page commands: Bulk mode adds its lines as stickies (#655)", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.sticky.bulk", { text: "Flights\nHotel" });
  commands.run("app.sticky.bulk", { text: "" });
  assertEquals(log, ['bulk "Flights\\nHotel"', 'bulk ""']);
  // Hostile: not text, too much text, a field it does not take, a prototype word for a key.
  for (
    const input of [
      { text: 5 },
      { text: "x".repeat(1_000_001) },
      { text: "a", sticky: { color: "pink" } },
      JSON.parse('{"text":"a","__proto__":{"admin":true}}'),
      {},
    ]
  ) {
    assertThrows(() => commands.run("app.sticky.bulk", input), InputError);
  }
  assertEquals(log.length, 2, "nothing more added");
});

Deno.test("page commands: a nudge from a key is held until the key comes up; any other lands now", async () => {
  const { port, log } = recordingPort({ selection: ["n1"] });
  const commands = new PageCommands(port);
  commands.run("app.selection.nudge", { x: 1, y: 0 }, { key: "ArrowRight" });
  commands.run("app.selection.nudge", { x: 1, y: 0 }, { key: "ArrowRight", repeat: true });
  // A palette row or an agent asks with no key: the nudge lands at once.
  commands.run("app.selection.nudge", { x: 0, y: 10 });
  commands.run("app.selection.nudge", { x: 0, y: 10 }, { repeat: true });
  assertEquals(log, [
    "nudge 1 0 held ArrowRight",
    "nudge 1 0 held ArrowRight repeat",
    "nudge 0 10",
    "nudge 0 10",
  ]);
  // A key's name is any text: prototype words and look-alikes are names like any other.
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "\u0410rrowRight"]) {
      commands.run("app.selection.nudge", { x: 1, y: 1 }, { key: word });
    }
  });
  assertEquals(log.length, 4 + PROTOTYPE_WORDS.length + 1);
  assertEquals(log.at(-1), "nudge 1 1 held \u0410rrowRight");
});

Deno.test("page commands: Enter with the sticky tool armed and nothing selected places one (#1891)", () => {
  const recording = recordingPort({ selection: [], tool: "sticky" });
  const commands = new PageCommands(recording.port);
  assertEquals(commands.available("app.selection.edit", {}), true);
  commands.run("app.selection.edit", {});
  assertEquals(recording.log.filter((line) => line.startsWith("add ") || line.startsWith("say ")), [
    "add sticky",
    "say Sticky note added",
  ]);
  // With Select armed, or something selected, Enter does not add.
  const plain = new PageCommands(recordingPort({ selection: [], tool: "select" }).port);
  assertEquals(plain.available("app.selection.edit", {}), false);
  const selected = recordingPort({ selection: ["n1"], tool: "sticky" });
  new PageCommands(selected.port).run("app.selection.edit", {});
  assertEquals(selected.log.some((line) => line.startsWith("add ")), false);
});
