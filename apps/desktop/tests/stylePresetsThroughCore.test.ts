/**
 * @module
 * The vault's style presets through the core (#223, ADR-0233): the person saves, renames and
 * removes them with `vault.style.preset.*`, the app snapshot shows them by name and every window
 * hears the app changed, another device opening the vault reads the same list, an agent is
 * answered the presets alone and lists them to paste one, hostile input changes nothing, a vault
 * moved while open refuses the change by name, and the vault's export writes them as
 * `style-presets.json`.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, type AppEvent } from "@notorious/core";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { renameWhenFree } from "./movedVault.ts";

/**
 * A sticky's style as Copy style keeps it.
 */
const STICKY = Object.freeze({ fill: "light_yellow", textAlign: "center", fontSize: "auto" });

/**
 * A core with one vault open, in a temporary folder removed after `run`.
 */
async function withVault(
  run: (core: AppCore, path: string, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-preset-" }));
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
    await core.runCommand("app.vault.create", { name: "Presets", location: root });
    const path = (await core.snapshot()).vault?.path ?? "";
    await run(core, path, root);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The open vault's style presets as the app snapshot sends them.
 */
async function presetsOf(core: AppCore): Promise<readonly unknown[]> {
  return present((await core.snapshot()).vault, "the open vault").stylePresets;
}

/**
 * The style presets an answer of `vault.style.preset.*` holds: the app's `vault.stylePresets`.
 */
function answeredPresets(answer: unknown): unknown {
  return Reflect.get(Object(Reflect.get(Object(answer), "vault")), "stylePresets");
}

Deno.test("style presets: the person's changes are in the app snapshot, and every window hears them", async () => {
  await withVault(async (core, path, root) => {
    assertEquals(await presetsOf(core), []);
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    const saved = await core.runCommand("vault.style.preset.save", {
      name: "Note",
      kind: "sticky",
      style: STICKY,
    });
    const made = Reflect.get(Object(present((await presetsOf(core))[0])), "id");
    assert(typeof made === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(made), String(made));
    assertEquals(answeredPresets(saved), [{
      id: made,
      name: "Note",
      kind: "sticky",
      style: STICKY,
    }]);
    assert(events.some((event) => event.type === "app.changed"));
    const shape = { fill: "#2e8b57", shape: "circle" };
    await core.runCommand("vault.style.preset.save", {
      id: "go",
      name: "Go",
      kind: "shape",
      style: shape,
    });
    await core.runCommand("vault.style.preset.rename", { id: made, name: "Yellow note" });
    await core.runCommand("vault.style.preset.save", {
      id: "x",
      name: "X",
      kind: "text",
      style: {},
    });
    const removed = await core.runCommand("vault.style.preset.remove", { id: "x" });
    const expected = [
      { id: "go", name: "Go", kind: "shape", style: shape },
      { id: made, name: "Yellow note", kind: "sticky", style: STICKY },
    ];
    assertEquals(answeredPresets(removed), expected);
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
      assertEquals(await presetsOf(reader), expected);
    } finally {
      await reader.close();
    }
  });
});

Deno.test("style presets: an agent is answered the presets alone, and lists them to paste one", async () => {
  await withVault(async (core) => {
    const vault = (await core.snapshot()).vault?.id ?? null;
    const preset = { id: "note", name: "Note", kind: "sticky", style: STICKY };
    assertEquals(
      await core.runAgentCommand("vault.style.preset.save", preset, vault),
      { stylePresets: [preset] },
    );
    assertEquals(await core.runAgentCommand("vault.style.preset.list", {}, null), {
      stylePresets: [preset],
    });
    // A refusal names the problem, not the person's folders.
    const refused = await assertRejects(() =>
      core.runAgentCommand(
        "vault.style.preset.save",
        { name: "NOTE", kind: "sticky", style: {} },
        vault,
      )
    );
    assert(refused instanceof Error && refused.message.includes("style preset named"));
    assertEquals(await presetsOf(core), [preset]);
  });
});

Deno.test("style presets: hostile input is refused and leaves the presets as they were", async () => {
  await withVault(async (core) => {
    const preset = { id: "note", name: "Note", kind: "sticky", style: STICKY };
    await core.runCommand("vault.style.preset.save", preset);
    await expectPrototypeUntouched(async () => {
      const save = (input: Record<string, unknown>) =>
        assertRejects(() => core.runCommand("vault.style.preset.save", input));
      for (const name of ["", " Note", "‮etoN", "No​te", "x".repeat(65), "Nоte", null]) {
        await save({ name, kind: "sticky", style: {} });
      }
      for (const kind of ["", "__proto__", "constructor", "a b", 7, null]) {
        await save({ name: "Y", kind, style: {} });
      }
      for (const style of [null, "fill", { fill: 7 }, { borderWidth: 1e9 }, { shape: "blob" }]) {
        await save({ name: "Y", kind: "shape", style });
      }
      for (const id of ["a.b", "../x", "x".repeat(65), "note"]) {
        await save({ id, name: "Y", kind: "shape", style: {} });
      }
      await assertRejects(() =>
        core.runCommand("vault.style.preset.rename", { id: "gone", name: "Z" })
      );
      await assertRejects(() => core.runCommand("vault.style.preset.remove", { id: "gone" }));
    });
    assertEquals(await presetsOf(core), [preset]);
    // A prototype word is an ordinary id and name.
    for (const word of PROTOTYPE_WORDS.filter((one) => /^[A-Za-z0-9_-]{1,64}$/.test(one))) {
      await core.runCommand("vault.style.preset.save", {
        id: word,
        name: word,
        kind: "sticky",
        style: {},
      });
    }
    const ids = (await presetsOf(core)).map((one) => Reflect.get(Object(one), "id"));
    assert(ids.includes("__proto__"), ids.join(", "));
  });
});

Deno.test("style presets: the 51st is refused, and none of the 50 is lost", async () => {
  await withVault(async (core) => {
    for (let index = 0; index < 50; index++) {
      await core.runCommand("vault.style.preset.save", {
        name: `Preset ${index}`,
        kind: "sticky",
        style: STICKY,
      });
    }
    await assertRejects(
      () =>
        core.runCommand("vault.style.preset.save", { name: "Extra", kind: "sticky", style: {} }),
      Error,
      "at most 50",
    );
    assertEquals((await presetsOf(core)).length, 50);
  });
});

Deno.test("style presets: a vault moved while open refuses the change by name, then takes it again", async () => {
  await withVault(async (core, path, root) => {
    const preset = { id: "note", name: "Note", kind: "sticky", style: STICKY };
    await core.runCommand("vault.style.preset.save", preset);
    const away = join(root, "Away");
    await renameWhenFree(path, away);
    try {
      await assertRejects(
        () => core.runCommand("vault.style.preset.save", { name: "Go", kind: "shape", style: {} }),
        Error,
        "moved",
      );
      await assertRejects(
        () => core.runCommand("vault.style.preset.remove", { id: "note" }),
        Error,
        "moved",
      );
      assertEquals(await presetsOf(core), [preset]);
    } finally {
      await renameWhenFree(away, path);
    }
    await core.runCommand("vault.style.preset.save", { name: "Go", kind: "shape", style: {} });
    assertEquals((await presetsOf(core)).length, 2);
  });
});

Deno.test("style presets: the vault's export writes them, a project's does not", async () => {
  await withVault(async (core, _path, root) => {
    const out = join(root, "Exports");
    await Deno.mkdir(out);
    const project = present((await core.createProject("Japan", null)).created, "Japan");
    await core.createBoard("Planning", project);
    const presets = [
      { id: "go", name: "Go", kind: "shape", style: { fill: "#2e8b57" } },
      { id: "note", name: "Note", kind: "sticky", style: STICKY },
    ];
    for (const preset of presets) await core.runCommand("vault.style.preset.save", preset);
    const vault = await core.exportVault("canvas", out);
    assert(vault.written.includes("Presets/style-presets.json"), vault.written.join(", "));
    assertEquals(
      JSON.parse(await Deno.readTextFile(join(out, "Presets", "style-presets.json"))),
      presets,
    );
    const result = await core.exportProject(project, "canvas", out);
    assert(!result.written.some((name) => name.endsWith("style-presets.json")));
  });
});
