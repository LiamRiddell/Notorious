/**
 * @module
 * The vault's brand colors through the core (#221, ADR-0182): the person adds, renames, moves and
 * removes them with `vault.brand.color.*`, the app snapshot shows them and every window hears the
 * app changed, another device opening the vault reads the same list, an agent is answered the
 * colors alone, hostile input changes nothing, a vault moved while open refuses the change by
 * name, and the vault's export writes them as `brand-colors.json`.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, type AppEvent } from "@notorious/core";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { renameWhenFree } from "./movedVault.ts";

/**
 * A core with one vault open, in a temporary folder removed after `run`.
 */
async function withVault(
  run: (core: AppCore, path: string, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-brand-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginCommands: CORE_PLUGIN_PACKAGES,
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "Brand", location: root });
    const path = (await core.snapshot()).vault?.path ?? "";
    await run(core, path, root);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The open vault's brand colors as the app snapshot sends them.
 */
async function brandColorsOf(core: AppCore): Promise<readonly unknown[]> {
  return present((await core.snapshot()).vault, "the open vault").brandColors;
}

/**
 * The brand colors an answer of `vault.brand.color.*` holds: the app's `vault.brandColors`.
 */
function answeredColors(answer: unknown): unknown {
  return Reflect.get(Object(Reflect.get(Object(answer), "vault")), "brandColors");
}

Deno.test("brand colors: the person's changes are in the app snapshot, and every window hears them", async () => {
  await withVault(async (core, path, root) => {
    assertEquals(await brandColorsOf(core), []);
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    const added = await core.runCommand("vault.brand.color.add", { name: "Ink", hex: "#111111" });
    const made = Reflect.get(Object(present((await brandColorsOf(core))[0])), "id");
    assert(typeof made === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(made), String(made));
    assertEquals(answeredColors(added), [{ id: made, name: "Ink", hex: "#111111" }]);
    assert(events.some((event) => event.type === "app.changed"));
    await core.runCommand("vault.brand.color.add", { id: "sea", name: "Sea", hex: "#2e8b57" });
    await core.runCommand("vault.brand.color.add", {
      id: "sun",
      name: "Sun",
      hex: "#ffcc00",
      before: made,
    });
    await core.runCommand("vault.brand.color.rename", { id: "sea", name: "Sea green" });
    await core.runCommand("vault.brand.color.reorder", { id: made, before: null });
    const removed = await core.runCommand("vault.brand.color.remove", { id: "sun" });
    const expected = [
      { id: "sea", name: "Sea green", hex: "#2e8b57" },
      { id: made, name: "Ink", hex: "#111111" },
    ];
    assertEquals(answeredColors(removed), expected);
    stop();
    // Another device opening the vault from its folder reads the same list.
    await core.close();
    const reader = await AppCore.start(
      {
        appState: new MemoryAppState(),
        person: "Reader",
        defaultLocation: root,
        pluginCommands: CORE_PLUGIN_PACKAGES,
      },
      () => newId(),
    );
    try {
      await reader.runCommand("app.vault.open", { path });
      assertEquals(await brandColorsOf(reader), expected);
    } finally {
      await reader.close();
    }
  });
});

Deno.test("brand colors: an agent is answered the colors alone, never the app", async () => {
  await withVault(async (core) => {
    const vault = (await core.snapshot()).vault?.id ?? null;
    const answer = await core.runAgentCommand(
      "vault.brand.color.add",
      { id: "ink", name: "Ink", hex: "#111111" },
      vault,
    );
    assertEquals(answer, { brandColors: [{ id: "ink", name: "Ink", hex: "#111111" }] });
    assertEquals(
      await core.runAgentCommand("vault.brand.color.rename", { id: "ink", name: "Ink 2" }, null),
      { brandColors: [{ id: "ink", name: "Ink 2", hex: "#111111" }] },
    );
    // A refusal names the problem, not the person's folders.
    const refused = await assertRejects(() =>
      core.runAgentCommand("vault.brand.color.add", { name: "INK 2", hex: "#222222" }, vault)
    );
    assert(refused instanceof Error && refused.message.includes("brand color named"));
    assertEquals(await brandColorsOf(core), [{ id: "ink", name: "Ink 2", hex: "#111111" }]);
  });
});

Deno.test("brand colors: hostile input is refused and leaves the colors as they were", async () => {
  await withVault(async (core) => {
    await core.runCommand("vault.brand.color.add", { id: "ink", name: "Ink", hex: "#111111" });
    await expectPrototypeUntouched(async () => {
      const add = (input: Record<string, unknown>) =>
        assertRejects(() => core.runCommand("vault.brand.color.add", input));
      for (const hex of ["#ABCDEF", "#abc", "red", "", null, 7, "#11111g"]) {
        await add({ name: "X", hex });
      }
      for (const name of ["", " Ink", "‮knI", "In​k", "x".repeat(65), "Іnk", null]) {
        await add({ name, hex: "#222222" });
      }
      for (const id of ["a.b", "../x", "x".repeat(65), "ink"]) {
        await add({ id, name: "Y", hex: "#222222" });
      }
      await add({ name: "Y", hex: "#222222", before: "gone" });
      await assertRejects(() =>
        core.runCommand("vault.brand.color.rename", { id: "gone", name: "Z" })
      );
      await assertRejects(() => core.runCommand("vault.brand.color.remove", { id: "gone" }));
      await assertRejects(() => core.runCommand("vault.brand.color.reorder", { id: "ink" }));
    });
    assertEquals(await brandColorsOf(core), [{ id: "ink", name: "Ink", hex: "#111111" }]);
    // A prototype word is an ordinary id and name.
    for (const word of PROTOTYPE_WORDS.filter((one) => /^[A-Za-z0-9_-]{1,64}$/.test(one))) {
      await core.runCommand("vault.brand.color.add", { id: word, name: word, hex: "#333333" });
    }
    const ids = (await brandColorsOf(core)).map((color) => Reflect.get(Object(color), "id"));
    assert(ids.includes("__proto__"), ids.join(", "));
  });
});

Deno.test("brand colors: the 51st is refused, and none of the 50 is lost", async () => {
  await withVault(async (core) => {
    for (let index = 0; index < 50; index++) {
      await core.runCommand("vault.brand.color.add", { name: `Color ${index}`, hex: "#000000" });
    }
    await assertRejects(
      () => core.runCommand("vault.brand.color.add", { name: "Extra", hex: "#000000" }),
      Error,
      "at most 50",
    );
    assertEquals((await brandColorsOf(core)).length, 50);
  });
});

Deno.test("brand colors: a vault moved while open refuses the change by name, then takes it again", async () => {
  await withVault(async (core, path, root) => {
    await core.runCommand("vault.brand.color.add", { id: "ink", name: "Ink", hex: "#111111" });
    const away = join(root, "Away");
    await renameWhenFree(path, away);
    try {
      await assertRejects(
        () => core.runCommand("vault.brand.color.add", { name: "Sea", hex: "#2e8b57" }),
        Error,
        "moved",
      );
      await assertRejects(
        () => core.runCommand("vault.brand.color.remove", { id: "ink" }),
        Error,
        "moved",
      );
      assertEquals(await brandColorsOf(core), [{ id: "ink", name: "Ink", hex: "#111111" }]);
    } finally {
      await renameWhenFree(away, path);
    }
    await core.runCommand("vault.brand.color.add", { id: "sea", name: "Sea", hex: "#2e8b57" });
    assertEquals((await brandColorsOf(core)).length, 2);
  });
});

Deno.test("brand colors: the vault's export writes them, a project's does not", async () => {
  await withVault(async (core, _path, root) => {
    const out = join(root, "Exports");
    await Deno.mkdir(out);
    const project = present((await core.createProject("Japan", null)).created, "Japan");
    await core.createBoard("Planning", project);
    const colors = [
      { id: "ink", name: "Ink", hex: "#111111" },
      { id: "sea", name: "Sea", hex: "#2e8b57" },
    ];
    for (const color of colors) await core.runCommand("vault.brand.color.add", color);
    const vault = await core.exportVault("canvas", out);
    assert(vault.written.includes("Brand/brand-colors.json"), vault.written.join(", "));
    assertEquals(
      JSON.parse(await Deno.readTextFile(join(out, "Brand", "brand-colors.json"))),
      colors,
    );
    const result = await core.exportProject(project, "canvas", out);
    assert(!result.written.some((name) => name.endsWith("brand-colors.json")));
  });
});

Deno.test("brand colors: an agent lists them in the order palettes show, and a listing changes nothing", async () => {
  await withVault(async (core) => {
    const vault = (await core.snapshot()).vault?.id ?? null;
    assertEquals(await core.runAgentCommand("vault.brand.color.list", {}, vault), {
      brandColors: [],
    });
    await core.runAgentCommand(
      "vault.brand.color.add",
      { id: "ink", name: "Ink", hex: "#111111" },
      vault,
    );
    await core.runAgentCommand(
      "vault.brand.color.add",
      { id: "sea", name: "Sea", hex: "#2e8b57", before: "ink" },
      vault,
    );
    const listed = await core.runAgentCommand("vault.brand.color.list", {}, vault);
    // Only the colors, never the app, which names the person's folders.
    assertEquals(Object.keys(Object(listed)), ["brandColors"]);
    assertEquals(listed, {
      brandColors: [
        { id: "sea", name: "Sea", hex: "#2e8b57" },
        { id: "ink", name: "Ink", hex: "#111111" },
      ],
    });
    // The list is what the app snapshot shows the person, and listing again answers the same.
    assertEquals(Reflect.get(Object(listed), "brandColors"), await brandColorsOf(core));
    assertEquals(await core.runAgentCommand("vault.brand.color.list", {}, null), listed);
    // Moving one is seen by the next listing.
    await core.runAgentCommand("vault.brand.color.reorder", { id: "sea", before: null }, vault);
    const ids = Reflect.get(
      Object(await core.runAgentCommand("vault.brand.color.list", {}, vault)),
      "brandColors",
    );
    assert(Array.isArray(ids));
    assertEquals(ids.map((color) => Reflect.get(Object(color), "id")), ["ink", "sea"]);
  });
});

Deno.test("brand colors: hostile: listing refuses a stray field or a bad scope, names no folder and changes nothing", async () => {
  await withVault(async (core, path) => {
    await core.runCommand("vault.brand.color.add", { id: "ink", name: "Ink", hex: "#111111" });
    const before = await brandColorsOf(core);
    await expectPrototypeUntouched(async () => {
      const answer = await core.runCommand("vault.brand.color.list", {});
      assertEquals(Object(answer), { brandColors: before });
      assert(!JSON.stringify(answer).includes(path), "the answer names the vault's folder");
      for (const input of [{ id: "ink" }, { vault: "x" }, { constructor: 1 }, null, "x", 7, []]) {
        await assertRejects(() => core.runCommand("vault.brand.color.list", input));
      }
      // A vault the agent's scope names but this computer does not hold is refused by name.
      await assertRejects(() => core.runAgentCommand("vault.brand.color.list", {}, "0@0"));
    });
    assertEquals(await brandColorsOf(core), before);
  });
});
