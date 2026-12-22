/**
 * @module
 * The pen's presets (#1100, ADR-0295): three for each tool, the last chosen for each, and the
 * pressure switch, kept on this device and read back item by item. A corrupt, oversized or
 * prototype-shaped value reads as the defaults, a bad preset drops only itself, a color that is
 * no `auto`, `#rrggbb` or palette color is refused (look-alikes included), a thickness out of
 * range is refused, a slot past the third is refused, and two windows changing at once both keep
 * their change.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { DEFAULT_PEN_PRESETS } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import {
  isPresetColor,
  PEN_PRESETS_SETTING,
  penToolOf,
  readPenPresets,
  withChosen,
  withPreset,
  withPressure,
} from "../src/penPresets.ts";

Deno.test("pen presets: the defaults draw as the pen and the highlighter always did", () => {
  assertEquals(readPenPresets(undefined), DEFAULT_PEN_PRESETS);
  assertEquals(DEFAULT_PEN_PRESETS.pen[DEFAULT_PEN_PRESETS.chosen.pen], {
    color: "auto",
    width: 4,
  });
  assertEquals(DEFAULT_PEN_PRESETS.highlighter[DEFAULT_PEN_PRESETS.chosen.highlighter], {
    color: "yellow",
    width: 16,
  });
  assertEquals(DEFAULT_PEN_PRESETS.pressure, true);
});

Deno.test("pen presets: a preset set is kept and chosen; a choice and the switch change alone", () => {
  const set = withPreset(DEFAULT_PEN_PRESETS, "pen", 2, { color: "#a1b2c3", width: 24 });
  assertEquals(set.pen[2], { color: "#a1b2c3", width: 24 });
  assertEquals(set.chosen.pen, 2);
  assertEquals(set.chosen.highlighter, DEFAULT_PEN_PRESETS.chosen.highlighter);
  assertEquals(set.highlighter, DEFAULT_PEN_PRESETS.highlighter);
  assertEquals(withChosen(set, "highlighter", 1).chosen, { pen: 2, highlighter: 1 });
  assertEquals(withPressure(set, false).pressure, false);
  assertEquals(withPressure(set, false).pen, set.pen);
});

Deno.test("pen presets: a slot, a thickness or a color out of range changes nothing", () => {
  for (const slot of [-1, 3, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(
      withPreset(DEFAULT_PEN_PRESETS, "pen", slot, { color: "red", width: 4 }),
      DEFAULT_PEN_PRESETS,
    );
    assertEquals(withChosen(DEFAULT_PEN_PRESETS, "pen", slot), DEFAULT_PEN_PRESETS);
  }
  for (const width of [0, 25, 4.5, -3, Number.NaN, 1e9]) {
    assertEquals(
      withPreset(DEFAULT_PEN_PRESETS, "pen", 0, { color: "red", width }),
      DEFAULT_PEN_PRESETS,
    );
  }
  assertEquals(
    withPreset(DEFAULT_PEN_PRESETS, "pen", 0, { color: "nope", width: 4 }),
    DEFAULT_PEN_PRESETS,
  );
});

Deno.test("pen presets: colors are auto, #rrggbb in lower case or a palette name, nothing else", () => {
  for (const good of ["auto", "red", "light_yellow", "#a1b2c3"]) {
    assertEquals(isPresetColor(good), true, good);
  }
  for (
    const bad of [
      "#A1B2C3",
      "#abc",
      "ａuto",
      "rеd",
      "＃a1b2c3",
      "red ",
      "url(x)",
      "javascript:1",
      "<script>",
      "none",
      "",
      7,
      null,
      "constructor",
      "__proto__",
    ]
  ) assertEquals(isPresetColor(bad), false, String(bad));
});

Deno.test("hostile: a corrupt or odd kept value reads as the defaults; a bad part drops only itself", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const value of [
        null,
        7,
        true,
        "",
        "{",
        "[]",
        "null",
        '"x"',
        "[".repeat(5_000),
        "x".repeat(5_000),
      ]
    ) {
      assertEquals(readPenPresets(value), DEFAULT_PEN_PRESETS, String(value).slice(0, 20));
    }
    const kept = readPenPresets(JSON.stringify({
      pen: [
        { color: "red", width: 3 },
        { color: "ｒed", width: 3 },
        { color: "#A1B2C3", width: 3 },
        { color: "red", width: 3 },
      ],
      highlighter: "not a list",
      chosen: { pen: 9, highlighter: 2 },
      pressure: "yes",
    }));
    assertEquals(kept.pen[0], { color: "red", width: 3 });
    assertEquals(kept.pen[1], DEFAULT_PEN_PRESETS.pen[1], "a look-alike color drops only itself");
    assertEquals(kept.pen[2], DEFAULT_PEN_PRESETS.pen[2], "upper case is not stored form");
    assertEquals(kept.highlighter, DEFAULT_PEN_PRESETS.highlighter);
    assertEquals(kept.chosen, { pen: DEFAULT_PEN_PRESETS.chosen.pen, highlighter: 2 });
    assertEquals(kept.pressure, true);
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      assertEquals(
        readPenPresets(JSON.stringify({ [word]: { color: "red", width: 3 } })),
        DEFAULT_PEN_PRESETS,
      );
      assertEquals(
        readPenPresets(JSON.stringify({ pen: [{ color: word, width: 3 }] })).pen,
        DEFAULT_PEN_PRESETS.pen,
        word,
      );
    }
    // An own property named like a prototype word is not read as a field.
    assertEquals(readPenPresets('{"__proto__":{"pressure":false}}').pressure, true);
  });
});

Deno.test("pen presets: tools are the pen and the highlighter, no other word", () => {
  assertEquals(penToolOf("pen"), "pen");
  assertEquals(penToolOf("highlighter"), "highlighter");
  for (const word of [...PROTOTYPE_WORDS, "eraser", "Pen", "pen ", "", "реn"]) {
    try {
      penToolOf(word);
      throw new Error(`accepted ${word}`);
    } catch (error) {
      assertEquals(error instanceof Error && error.message.startsWith("tool:"), true, word);
    }
  }
});

/**
 * A core on a fresh app state.
 */
async function started(appState = new MemoryAppState()) {
  const root = await Deno.makeTempDir({ prefix: "notorious-pen-" });
  // The pen's Pressure switch is held back for the MVP (ADR-0421); the developer switch opens it.
  const options = {
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    unreleasedPlugins: true,
  };
  const core = await AppCore.start(options, () => newId());
  // The start tells the windows once more when its background work ends (the model list, the
  // rates for the Solve workers); the tests count only what their own commands tell.
  await core.startupSettled();
  return { core, appState, options, root };
}

Deno.test("pen presets: through the commands, in the snapshot, kept across a restart", async () => {
  const { core, options, appState, root } = await started();
  const events: string[] = [];
  const stop = core.listen((event) => events.push(event.type));
  try {
    // A fresh device has the defaults; the three commands change them and tell the windows.
    assertEquals((await core.snapshot()).penPresets, DEFAULT_PEN_PRESETS);
    await core.runCommand("app.pen.preset.set", { tool: "pen", slot: 0, color: "blue", width: 12 });
    await core.runCommand("app.pen.preset.select", { tool: "highlighter", slot: 2 });
    await core.runCommand("app.pen.pressure.set", { on: false });
    const kept = (await core.snapshot()).penPresets;
    assertEquals(kept.pen[0], { color: "blue", width: 12 });
    assertEquals(kept.chosen, { pen: 0, highlighter: 2 });
    assertEquals(kept.pressure, false);
    // Each of the three commands tells the windows once, and nothing else does while the test runs.
    assertEquals(events.filter((type) => type === "app.changed").length, 3, "windows told");
    // Input out of shape is refused by name and changes nothing.
    const refused = [
      { tool: "pen", slot: 3, color: "red", width: 4 },
      { tool: "pen", slot: 0, color: "#FFFFFF", width: 4 },
      { tool: "pen", slot: 0, color: "red", width: 25 },
      { tool: "pen", slot: 0, color: "red", width: 4.5 },
      { tool: "eraser", slot: 0, color: "red", width: 4 },
      { tool: "__proto__", slot: 0, color: "red", width: 4 },
      { tool: "pen", slot: 0, color: "ｒed", width: 4 },
      { tool: "pen", slot: 0, color: "not_a_color", width: 4 },
      { tool: "pen", slot: 0, color: "red" },
      { tool: "pen", slot: 0, color: "red", width: 4, extra: 1 },
    ];
    for (const input of refused) {
      await assertRejects(() => core.runCommand("app.pen.preset.set", input));
    }
    await assertRejects(() => core.runCommand("app.pen.preset.select", { tool: "pen", slot: -1 }));
    await assertRejects(() => core.runCommand("app.pen.pressure.set", { on: "yes" }));
    assertEquals((await core.snapshot()).penPresets, kept, "a refusal changes nothing");
  } finally {
    stop();
    await core.close();
  }
  // A restart reads the presets back; a corrupt kept value reads as the defaults.
  const again = await AppCore.start(options, () => newId());
  try {
    assertEquals((await again.snapshot()).penPresets.pen[0], { color: "blue", width: 12 });
    await appState.setSetting(PEN_PRESETS_SETTING, "not json");
    assertEquals((await again.snapshot()).penPresets, DEFAULT_PEN_PRESETS);
  } finally {
    await again.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("pen presets: two windows changing at once both keep their change", async () => {
  const { core, root } = await started();
  try {
    await Promise.all([
      core.runCommand("app.pen.preset.set", { tool: "pen", slot: 0, color: "red", width: 3 }),
      core.runCommand("app.pen.preset.set", {
        tool: "highlighter",
        slot: 1,
        color: "cyan",
        width: 20,
      }),
      core.runCommand("app.pen.pressure.set", { on: false }),
    ]);
    const kept = (await core.snapshot()).penPresets;
    assertEquals(kept.pen[0], { color: "red", width: 3 });
    assertEquals(kept.highlighter[1], { color: "cyan", width: 20 });
    assertEquals(kept.pressure, false);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});
