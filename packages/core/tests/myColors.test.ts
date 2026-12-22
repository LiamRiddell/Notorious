/**
 * @module
 * My colors (#219): a custom color added goes first, once, 50 at most, the oldest dropped; one
 * removed goes; kept in the app data folder and read back after a restart; read item by item, so
 * a corrupt, oversized or prototype-shaped value reads as none and a bad item drops only itself;
 * two adds at once (two windows) both kept; every window told; and anything that is not
 * `#rrggbb` refused by the command's schema, look-alikes and upper case included.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { MY_COLORS_SETTING, readMyColors, withColor, withoutColor } from "../src/myColors.ts";

/**
 * A color numbered `index`, `#0000..`.
 */
function color(index: number): string {
  return `#${index.toString(16).padStart(6, "0")}`;
}

Deno.test("my colors: newest first, once each, 50 at most, and removed", () => {
  let colors: readonly string[] = [];
  for (let index = 0; index < 60; index++) colors = withColor(colors, color(index));
  assertEquals(colors.length, 50);
  assertEquals(colors[0], color(59));
  assertEquals(colors.at(-1), color(10), "the oldest dropped");
  colors = withColor(colors, color(30));
  assertEquals([colors[0], colors.filter((each) => each === color(30)).length], [color(30), 1]);
  assertEquals(withoutColor(colors, color(30)).includes(color(30)), false);
  assertEquals(withoutColor(colors, "#abcdef"), colors, "removing one not there changes nothing");
});

Deno.test("hostile: a corrupt or odd kept value reads as none; a bad item drops only itself", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [null, 7, true, "", "{", "{}", "null", '"#ffffff"', "[".repeat(5_000)]) {
      assertEquals(readMyColors(value), [], String(value).slice(0, 20));
    }
    assertEquals(
      readMyColors(
        JSON.stringify(["#a1b2c3", "#A1B2C3", "#a1b2c3", "red", "#ａ1b2c3", 7, "#a1b2c4"]),
      ),
      ["#a1b2c3", "#a1b2c4"],
    );
    assertEquals(readMyColors(JSON.stringify([...PROTOTYPE_WORDS, ...TEXT_EDGES])), []);
    // Longer than 50 colors take: no list this core wrote.
    assertEquals(readMyColors(JSON.stringify(Array(200).fill("#ffffff"))), []);
  });
});

/**
 * A core on a fresh app state, with a vault open.
 */
async function started(appState = new MemoryAppState()) {
  const root = await Deno.makeTempDir({ prefix: "notorious-colors-" });
  const options = { appState, person: "Sam", defaultLocation: join(root, "Documents") };
  const core = await AppCore.start(options, () => newId());
  // The start tells the windows once more when its background work ends (the model list, the
  // rates for the Solve workers); the tests count only what their own commands tell.
  await core.startupSettled();
  return { core, appState, options, root };
}

Deno.test("my colors: through the commands, in the snapshot, kept across a restart", async () => {
  const { core, appState, options, root } = await started();
  const events: string[] = [];
  const stop = core.listen((event) => events.push(event.type));
  try {
    assertEquals((await core.snapshot()).colors, []);
    await core.runCommand("app.palette.color.add", { color: "#1a2b3c" });
    await core.runCommand("app.palette.color.add", { color: "#ff5a36" });
    assertEquals((await core.snapshot()).colors, ["#ff5a36", "#1a2b3c"]);
    // Each add tells the windows once, and nothing else does while the test runs.
    assertEquals(events.filter((type) => type === "app.changed").length, 2, "windows told");
    await core.runCommand("app.palette.color.remove", { color: "#ff5a36" });
    assertEquals((await core.snapshot()).colors, ["#1a2b3c"]);
    for (const bad of ["#FFFFFF", "ffffff", "#fff", "#ff5a3", "#ff5a366", "red", "＃ffffff", ""]) {
      await assertRejects(() => core.runCommand("app.palette.color.add", { color: bad }));
    }
    await assertRejects(() => core.runCommand("app.palette.color.add", {}));
  } finally {
    stop();
    await core.close();
  }
  const again = await AppCore.start(options, () => newId());
  try {
    assertEquals((await again.snapshot()).colors, ["#1a2b3c"]);
    // A corrupt setting reads as none and the next add starts afresh.
    await appState.setSetting(MY_COLORS_SETTING, "not json");
    assertEquals((await again.snapshot()).colors, []);
  } finally {
    await again.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("my colors: two windows adding at once both keep their color", async () => {
  const { core, root } = await started();
  try {
    const answers = await Promise.all(
      Array.from(
        { length: 12 },
        (_, index) => core.runCommand("app.palette.color.add", { color: color(index + 1) }),
      ),
    );
    assertEquals(answers.length, 12);
    const kept = (await core.snapshot()).colors;
    assertEquals(
      [...kept].sort(),
      Array.from({ length: 12 }, (_, index) => color(index + 1)).sort(),
    );
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});
