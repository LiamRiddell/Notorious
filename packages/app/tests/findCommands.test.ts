/**
 * The find commands on the page (#210): what each does to the bar, what is available while it is
 * closed, Escape closing it before anything else is stepped back, and hostile inputs refused by
 * name without opening anything.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { InputError } from "@notorious/commands";
import { PAGE_REGISTRY, PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

Deno.test("find commands: each does what its title says to the bar", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.find.open", {});
  commands.run("app.find.open", { query: "plan" });
  commands.run("app.find.set", { query: "budget", type: "stickies" });
  commands.run("app.find.set", { query: "budget" });
  commands.run("app.find.next", {});
  commands.run("app.find.previous", {});
  commands.run("app.find.select_all", {});
  commands.run("app.find.close", {});
  assertEquals(log, [
    "find open",
    "find open plan",
    "find set budget stickies",
    "find set budget all",
    "find next",
    "find previous",
    "find select all",
  ]);
});

Deno.test("find commands: opening and stepping are always available, selecting all needs the bar", () => {
  const closed = new PageCommands(recordingPort().port);
  assertEquals(closed.available("app.find.open", {}), true);
  assertEquals(
    closed.available("app.find.next", {}),
    true,
    "F3 never falls through to the webview",
  );
  assertEquals(closed.available("app.find.select_all", {}), false);
  const open = new PageCommands(recordingPort({ findOpen: true }).port);
  assertEquals(open.available("app.find.select_all", {}), true);
});

Deno.test("find commands: Escape closes the bar before it steps anything else back", () => {
  const recording = recordingPort({ findOpen: true, selection: ["a"], busy: true });
  const commands = new PageCommands(recording.port);
  commands.run("app.board.escape", {});
  assertEquals(recording.log, ["find close"]);
  commands.run("app.board.escape", {});
  assertEquals(recording.log.slice(1), ["cancel"]);
});

Deno.test("find commands: a query too long, a filter not in the list and extra fields are refused", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  for (
    const input of [
      { query: "x".repeat(257) },
      { query: 4 },
      { query: "a", type: "constructor" },
      { query: "a", type: ["all"] },
      { query: "a", extra: true },
      {},
      null,
    ]
  ) {
    assertThrows(() => commands.run("app.find.set", input), InputError);
  }
  assertThrows(() => commands.run("app.find.open", { query: 3 }), InputError);
  assertEquals(log, []);
});

Deno.test("find commands: hostile words are text and leave Object.prototype alone", async () => {
  await expectPrototypeUntouched(() => {
    const { port, log } = recordingPort();
    const commands = new PageCommands(port);
    const words = [...PROTOTYPE_WORDS, ...TEXT_EDGES.filter((text) => text.length <= 256)];
    for (const query of words) {
      // A lone surrogate is not text: it is refused by name, the one honest refusal here.
      if (query.isWellFormed()) {
        commands.run("app.find.set", { query });
        commands.run("app.find.open", { query });
      } else {
        assertThrows(() => commands.run("app.find.set", { query }), InputError);
      }
    }
    assertEquals(log.length, 2 * words.filter((word) => word.isWellFormed()).length);
    return Promise.resolve();
  });
});

Deno.test("find commands: replace opens the row, sets what a replace reads, and runs Replace and Replace all", () => {
  const { port, log } = recordingPort({ findOpen: true });
  const commands = new PageCommands(port);
  commands.run("app.find.replace_open", {});
  commands.run("app.find.replace_open", { query: "team" });
  commands.run("app.find.set", {
    query: "team",
    type: "notes",
    replacement: "crew",
    matchCase: true,
    wholeWord: false,
    replacing: true,
  });
  commands.run("app.find.replace", {});
  commands.run("app.find.replace_all", {});
  assertEquals(log, [
    "find open replacing",
    "find open team replacing",
    "find set team notes replacement=crew matchCase=true wholeWord=false replacing=true",
    "find replace",
    "find replace all",
  ]);
});

Deno.test("find commands: Replace and Replace all need the bar open, and Ctrl+H opens it with the row", () => {
  const closed = new PageCommands(recordingPort().port);
  assertEquals(closed.available("app.find.replace", {}), false);
  assertEquals(closed.available("app.find.replace_all", {}), false);
  assertEquals(closed.available("app.find.replace_open", {}), true);
  const open = new PageCommands(recordingPort({ findOpen: true }).port);
  assertEquals(open.available("app.find.replace", {}), true);
  assertEquals(open.available("app.find.replace_all", {}), true);
  const keys = PAGE_REGISTRY.get("app.find.replace_open")?.keys?.map((binding) => binding.keys);
  assertEquals(keys, ["Ctrl+H"]);
});

Deno.test("find commands: a replacement too long, options that are not true or false and extra fields are refused", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  for (
    const input of [
      { query: "a", replacement: "x".repeat(10_001) },
      { query: "a", replacement: 4 },
      { query: "a", matchCase: "yes" },
      { query: "a", wholeWord: 1 },
      { query: "a", replacing: null },
      { query: "a", replacement: "\uD83D" },
    ]
  ) {
    assertThrows(() => commands.run("app.find.set", input), InputError);
  }
  assertThrows(() => commands.run("app.find.replace_open", { query: 3 }), InputError);
  assertEquals(log, []);
});
