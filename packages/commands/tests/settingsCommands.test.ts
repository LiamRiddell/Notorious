/**
 * @module
 * `app.settings.open` and `app.settings.find` (design 4.2.6, #1733): registered view commands,
 * each once, whose inputs are read by name. A search of any length up to a generous cap is read
 * (and cut by the page), never refused; a setting id that is not a plain id, a section that is
 * not one and extra fields are refused.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  InputError,
  MAX_SETTINGS_INPUT,
  SETTINGS_FIND_INPUT,
  SETTINGS_OPEN_INPUT,
  SETTINGS_SECTION_IDS,
  VIEW_COMMANDS,
} from "../module.ts";

Deno.test("settings commands: are registered view commands, each once", () => {
  for (const name of ["app.settings.open", "app.settings.find"]) {
    const found = VIEW_COMMANDS.filter((command) => command.name === name);
    assertEquals(found.length, 1, name);
    assertEquals(found[0]?.kind, "view", `${name} changes only the person's screen`);
  }
});

Deno.test("settings commands: open reads a section, a setting id, both or neither", () => {
  assertEquals(SETTINGS_OPEN_INPUT.read({}, "input"), {});
  for (const section of SETTINGS_SECTION_IDS) {
    assertEquals(SETTINGS_OPEN_INPUT.read({ section }, "input"), { section });
  }
  assertEquals(SETTINGS_OPEN_INPUT.read({ setting: "wheel" }, "input"), { setting: "wheel" });
  assertEquals(
    SETTINGS_OPEN_INPUT.read({ section: "keyboard", setting: "singleKeys" }, "input"),
    { section: "keyboard", setting: "singleKeys" },
  );
});

Deno.test("settings commands: open refuses what is not a section or a plain setting id", () => {
  const refused: unknown[] = [
    { section: "Keyboard" },
    { section: "wheel" },
    { section: 3 },
    { setting: "" },
    { setting: "Wheel" },
    { setting: "scroll wheel" },
    { setting: "wheel\u0000" },
    { setting: "../wheel" },
    { setting: "<script>alert(1)</script>" },
    // A Cyrillic small a in place of the Latin one.
    { setting: "wheelа" },
    { setting: "a".repeat(65) },
    { setting: 7 },
    { extra: true },
    null,
    [],
    "wheel",
  ];
  for (const input of refused) {
    assertThrows(
      () => SETTINGS_OPEN_INPUT.read(input, "input"),
      InputError,
      undefined,
      JSON.stringify(input),
    );
  }
});

Deno.test("settings commands: find reads any search up to its cap and refuses the rest", () => {
  assertEquals(SETTINGS_FIND_INPUT.read({ query: "wheel" }, "input"), { query: "wheel" });
  assertEquals(SETTINGS_FIND_INPUT.read({ query: "" }, "input"), { query: "" });
  // A hostile 10,000 character query and a regular expression's characters are plain text.
  const long = "x".repeat(MAX_SETTINGS_INPUT);
  assertEquals(SETTINGS_FIND_INPUT.read({ query: long }, "input").query.length, MAX_SETTINGS_INPUT);
  assertEquals(SETTINGS_FIND_INPUT.read({ query: ".*(a+)+[" }, "input").query, ".*(a+)+[");
  for (
    const input of [
      {},
      { query: 5 },
      { query: null },
      { query: "x".repeat(MAX_SETTINGS_INPUT + 1) },
      { query: "a", extra: true },
      "wheel",
      null,
    ]
  ) {
    assertThrows(
      () => SETTINGS_FIND_INPUT.read(input, "input"),
      InputError,
      undefined,
      JSON.stringify(input).slice(0, 80),
    );
  }
});

Deno.test("settings commands: prototype words and script-shaped text are values or refusals", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      for (
        const [schema, input] of [
          [SETTINGS_OPEN_INPUT, { section: word, setting: word }],
          [SETTINGS_FIND_INPUT, { query: word }],
        ] as const
      ) {
        try {
          schema.read(input, "input");
        } catch (error) {
          if (!(error instanceof InputError)) throw error;
        }
      }
    }
  });
});
