/**
 * @module
 * The vault's templates through the core (#228, ADR-0232): the person saves blocks of a board as a
 * template with `vault.template.save`, the app snapshot lists it and every window hears the app
 * changed, `vault.template.read` answers the fragment a paste places, another device opening the
 * vault reads the same templates, an agent is answered the templates alone, hostile input changes
 * nothing, and a vault moved while open refuses the change by name.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { readFragment } from "@notorious/model/fragment";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, type AppEvent, composeWorkerEntries } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";
import { renameWhenFree } from "./movedVault.ts";

// The board-reading workers start from the app's entries, which join every plugin's model part (a
// sticky's among them, ADR-0384), and the core plans its edits in the app's board worker, as the
// app's core starts them.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * A core with one vault open holding board `Plan` with frame `f1` around note `n1`, sticky `s1`
 * outside it and a connector between the note and the sticky, in a temporary folder removed
 * after `run`.
 */
async function withBoard(
  run: (core: AppCore, board: string, path: string, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-templates-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
      // The built-in templates are held back for the alpha (ADR-0564); the developer switch opens them.
      unreleasedPlugins: true,
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "Templates", location: root });
    const path = (await core.snapshot()).vault?.path ?? "";
    const board = present((await boardInProject(core, "Plan")).board, "the board");
    const blocks = [
      { id: "f1", kind: "frame", x: 0, y: 0, w: 600, h: 400, text: "Week" },
      { id: "n1", kind: "note", x: 20, y: 40, w: 320, h: 120, text: "2 + 2", parent: "f1" },
      { id: "s1", kind: "sticky", x: 800, y: 0, w: 200, h: 200, text: "Later" },
    ];
    const done = await core.run(
      board,
      [
        ...blocks.map((block) => ({ command: "board.block.add", input: { block } })),
        { command: "board.connector.add", input: { id: "c1", from: "n1", to: "s1" } },
      ],
      null,
    );
    assert(done.ok, JSON.stringify(done));
    // The person's view hears the change a moment after the write is done.
    for (let tries = 0; (await core.openBoard(board)).blocks.length < 3 && tries < 250; tries++) {
      await new Promise((settle) => setTimeout(settle, 20));
    }
    await run(core, board, path, root);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The open vault's templates as the app snapshot sends them.
 */
async function templatesOf(core: AppCore): Promise<readonly Record<string, unknown>[]> {
  return present((await core.snapshot()).vault, "the open vault").templates;
}

Deno.test("templates: a saved template is listed, read back as its fragment, and heard by every window", async () => {
  await withBoard(async (core, board, path, root) => {
    assertEquals(await templatesOf(core), []);
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    await core.runCommand("vault.template.save", {
      board,
      blocks: ["f1"],
      name: "Weekly plan",
      description: "A frame for the week",
    });
    stop();
    assert(events.some((event) => event.type === "app.changed"));
    const [saved] = await templatesOf(core);
    const template = present(saved, "the template");
    assertEquals(template["name"], "Weekly plan");
    assertEquals(template["description"], "A frame for the week");
    // The frame and the note it holds; no window shows the board, so no preview.
    assertEquals(template["blocks"], 2);
    assertEquals(template["preview"], undefined);
    const read = await core.runCommand("vault.template.read", { template: template["id"] });
    const fragment = readFragment(JSON.parse(String(Reflect.get(Object(read), "fragment"))));
    assert(fragment.ok, JSON.stringify(fragment));
    assertEquals(fragment.fragment.blocks.map((block) => block.id).sort(), ["f1", "n1"]);
    // The connector reaches outside the template, so it is left out.
    assertEquals(fragment.fragment.connectors, []);
    // Named by no board, so placing it always lands where the person is looking.
    assertEquals(fragment.fragment.origin.board, null);
    // Saving changed nothing on the board.
    assertEquals((await core.openBoard(board)).blocks.length, 3);
    // Another device opening the vault from its folder reads the same templates.
    await core.close();
    const reader = await AppCore.start(
      {
        appState: new MemoryAppState(),
        person: "Reader",
        defaultLocation: root,
        pluginCommands: CORE_PLUGIN_PACKAGES,
        boardWorker: BOARD_WORKER_URL,
        unreleasedPlugins: true,
      },
      () => newId(),
    );
    try {
      await reader.runCommand("app.vault.open", { path });
      assertEquals(await templatesOf(reader), [template]);
    } finally {
      await reader.close();
    }
  });
});

Deno.test("templates: renamed, described again and removed, the board keeping its blocks", async () => {
  await withBoard(async (core, board) => {
    await core.runCommand("vault.template.save", { board, blocks: ["s1", "n1"], name: "Pair" });
    const id = present((await templatesOf(core))[0], "the template")["id"];
    assertEquals((await templatesOf(core))[0]?.["blocks"], 2);
    await core.runCommand("vault.template.rename", { template: id, name: "Two" });
    assertEquals((await templatesOf(core))[0]?.["description"], "");
    await core.runCommand("vault.template.rename", {
      template: id,
      name: "Two notes",
      description: "Linked",
    });
    const [renamed] = await templatesOf(core);
    assertEquals([renamed?.["name"], renamed?.["description"]], ["Two notes", "Linked"]);
    // The two blocks and the connector between them.
    const read = await core.runCommand("vault.template.read", { template: id });
    const fragment = JSON.parse(String(Reflect.get(Object(read), "fragment")));
    assertEquals(fragment.connectors.length, 1);
    await core.runCommand("vault.template.remove", { template: id });
    assertEquals(await templatesOf(core), []);
    await assertRejects(() => core.runCommand("vault.template.read", { template: id }));
    assertEquals((await core.openBoard(board)).blocks.length, 3);
  });
});

Deno.test("templates: an agent is answered the templates alone, never the app", async () => {
  await withBoard(async (core, board) => {
    const vault = (await core.snapshot()).vault?.id ?? null;
    const answer = await core.runAgentCommand(
      "vault.template.save",
      { board, blocks: ["s1"], name: "Sticky" },
      vault,
    );
    const keys = Object.keys(Object(answer));
    assertEquals(keys, ["templates"]);
    const listed = Reflect.get(Object(answer), "templates");
    assert(Array.isArray(listed) && listed.length === 1);
    const id = Reflect.get(Object(listed[0]), "id");
    const read = await core.runAgentCommand("vault.template.read", { template: id }, vault);
    assertEquals(Object.keys(Object(read)), ["fragment"]);
    assertEquals(
      await core.runAgentCommand("vault.template.remove", { template: id }, null),
      { templates: [] },
    );
  });
});

Deno.test("templates: hostile input is refused and leaves the templates as they were", async () => {
  await withBoard(async (core, board) => {
    await core.runCommand("vault.template.save", { board, blocks: ["s1"], name: "Kept" });
    const before = await templatesOf(core);
    await expectPrototypeUntouched(async () => {
      const save = (input: Record<string, unknown>) =>
        assertRejects(() => core.runCommand("vault.template.save", { board, ...input }));
      for (
        const name of ["", " Plan", "Plan ", "\u202EnalP", "Pl\u200Ban", "x".repeat(121), null, 7]
      ) {
        await save({ blocks: ["s1"], name });
      }
      await save({ blocks: ["s1"], name: "Ok", description: "x".repeat(501) });
      await save({ blocks: ["s1"], name: "Ok", description: "hidden\u0000" });
      for (const blocks of [[], ["gone"], ["../x"], ["s1", "s1"], "s1", null]) {
        await save({ blocks, name: "Ok" });
      }
      await assertRejects(() =>
        core.runCommand("vault.template.save", { board: "nope", blocks: ["s1"], name: "Ok" })
      );
      await assertRejects(() =>
        core.runCommand("vault.template.rename", { template: "gone", name: "Z" })
      );
      await assertRejects(() =>
        core.runCommand("vault.template.rename", { template: "../x", name: "Z" })
      );
      await assertRejects(() => core.runCommand("vault.template.remove", { template: "gone" }));
      await assertRejects(() => core.runCommand("vault.template.read", { template: "gone" }));
    });
    assertEquals(await templatesOf(core), before);
    // A prototype word is an ordinary name.
    for (const word of PROTOTYPE_WORDS.filter((one) => one.trim() === one && one !== "")) {
      await core.runCommand("vault.template.save", { board, blocks: ["s1"], name: word });
    }
    const names = (await templatesOf(core)).map((template) => template["name"]);
    assert(names.includes("__proto__"), names.join(", "));
  });
});

Deno.test("templates: a vault moved while open refuses the change by name, then takes it again", async () => {
  await withBoard(async (core, board, path, root) => {
    await core.runCommand("vault.template.save", { board, blocks: ["s1"], name: "Kept" });
    const id = present((await templatesOf(core))[0], "the template")["id"];
    const away = join(root, "Away");
    await renameWhenFree(path, away);
    try {
      await assertRejects(
        () => core.runCommand("vault.template.save", { board, blocks: ["n1"], name: "New" }),
        Error,
        "moved",
      );
      await assertRejects(
        () => core.runCommand("vault.template.remove", { template: id }),
        Error,
        "moved",
      );
      assertEquals((await templatesOf(core)).length, 1);
    } finally {
      await renameWhenFree(away, path);
    }
    await core.runCommand("vault.template.save", { board, blocks: ["n1"], name: "New" });
    assertEquals((await templatesOf(core)).map((template) => template["name"]), ["Kept", "New"]);
  });
});

Deno.test("templates: the vault's export writes them in templates, a project's does not", async () => {
  await withBoard(async (core, board, _path, root) => {
    await core.runCommand("vault.template.save", {
      board,
      blocks: ["f1"],
      name: "Week",
      description: "A frame for the week",
    });
    // The vault's export holds the template as a file of its own, its fragment one a paste reads.
    const out = join(root, "Exports");
    await Deno.mkdir(out);
    const vault = await core.exportVault("canvas", out);
    assert(vault.written.includes("Templates/templates/Week.json"), vault.written.join(", "));
    const file = JSON.parse(
      await Deno.readTextFile(join(out, "Templates", "templates", "Week.json")),
    );
    assertEquals([file.format, file.version, file.name, file.description], [
      "notorious.template",
      1,
      "Week",
      "A frame for the week",
    ]);
    const fragment = readFragment(file.fragment);
    assert(fragment.ok, JSON.stringify(fragment));
    assertEquals(fragment.fragment.blocks.length, 2);
    // A project's export leaves the vault's templates out.
    const project = present((await core.createProject("Japan", null)).created, "Japan");
    await core.createBoard("Planning", project);
    const result = await core.exportProject(project, "canvas", out);
    assert(!result.written.some((name) => name.includes("templates/")));
  });
});

Deno.test("templates: a built-in one is read for a paste and copied to My templates, never stored", async () => {
  await withBoard(async (core) => {
    // Read straight from the app: the vault holds nothing for it.
    const read = await core.runCommand("vault.template.read", { template: "builtin-kanban" });
    const fragment = readFragment(JSON.parse(String(Reflect.get(Object(read), "fragment"))));
    assert(fragment.ok, JSON.stringify(fragment));
    assertEquals(await templatesOf(core), []);
    // Copied, it is an ordinary template under a new id, named as asked or as the built-in.
    await core.runCommand("vault.template.copy", { template: "builtin-kanban" });
    await core.runCommand("vault.template.copy", {
      template: "builtin-retrospective",
      name: "Retro",
    });
    const copies = await templatesOf(core);
    assertEquals(copies.map((template) => template["name"]), ["Kanban", "Retro"]);
    for (const copy of copies) assert(!String(copy["id"]).startsWith("builtin-"));
    const kept = await core.runCommand("vault.template.read", { template: copies[0]?.["id"] });
    assertEquals(Reflect.get(Object(kept), "fragment"), Reflect.get(Object(read), "fragment"));
    // An agent is answered the templates alone.
    const vault = (await core.snapshot()).vault?.id ?? null;
    const answer = await core.runAgentCommand(
      "vault.template.copy",
      { template: "builtin-mind-map" },
      vault,
    );
    assertEquals(Object.keys(Object(answer)), ["templates"]);
  });
});

Deno.test("templates: hostile: a built-in cannot be renamed, deleted or copied when it is not one", async () => {
  await withBoard(async (core) => {
    await expectPrototypeUntouched(async () => {
      for (const template of ["builtin-nope", "builtin-", "__proto__", "kanban"]) {
        await assertRejects(() => core.runCommand("vault.template.copy", { template }));
      }
      await assertRejects(() =>
        core.runCommand("vault.template.copy", { template: "builtin-kanban", name: " Padded" })
      );
      await assertRejects(() =>
        core.runCommand("vault.template.rename", { template: "builtin-kanban", name: "Mine" })
      );
      await assertRejects(() =>
        core.runCommand("vault.template.remove", { template: "builtin-kanban" })
      );
      await assertRejects(() =>
        core.runCommand("vault.template.read", { template: "builtin-nope" })
      );
    });
    assertEquals(await templatesOf(core), []);
  });
});

Deno.test("templates: an agent lists the vault's templates and the built-in ones, without any blocks", async () => {
  await withBoard(async (core, board) => {
    const vault = (await core.snapshot()).vault?.id ?? null;
    // A new vault holds none of its own; the five built-in starters are always listed.
    const empty = await core.runAgentCommand("vault.template.list", {}, vault);
    assertEquals(Object.keys(Object(empty)), ["templates", "builtIn"]);
    assertEquals(Reflect.get(Object(empty), "templates"), []);
    const builtIn = Reflect.get(Object(empty), "builtIn");
    assert(Array.isArray(builtIn));
    assertEquals(builtIn.map((one) => Reflect.get(Object(one), "id")), [
      "builtin-brainstorm",
      "builtin-retrospective",
      "builtin-kanban",
      "builtin-flowchart",
      "builtin-mind-map",
    ]);
    // Each is a name, a description and a count; its blocks are read with vault.template.read.
    for (const one of builtIn) {
      assertEquals(Object.keys(Object(one)).sort(), ["blocks", "description", "id", "name"]);
    }
    // A saved template and a copied built-in join the vault's own, in the order the app lists.
    await core.runAgentCommand(
      "vault.template.save",
      { board, blocks: ["s1"], name: "Sticky" },
      vault,
    );
    await core.runAgentCommand("vault.template.copy", { template: "builtin-kanban" }, vault);
    const listed = await core.runAgentCommand("vault.template.list", {}, vault);
    const own = Reflect.get(Object(listed), "templates");
    assert(Array.isArray(own));
    assertEquals(own.map((one) => Reflect.get(Object(one), "name")), ["Kanban", "Sticky"]);
    // The list is what the app snapshot shows the person.
    assertEquals(own, [...(await templatesOf(core))]);
    // Listing changes nothing, and answers the same again.
    assertEquals(await core.runAgentCommand("vault.template.list", {}, vault), listed);
  });
});

Deno.test("templates: hostile: listing names no folder, refuses a stray field and changes nothing", async () => {
  await withBoard(async (core, _board, path) => {
    const before = await templatesOf(core);
    await expectPrototypeUntouched(async () => {
      const answer = await core.runCommand("vault.template.list", {});
      assertEquals(Object.keys(Object(answer)), ["templates", "builtIn"]);
      assert(!JSON.stringify(answer).includes(path), "the answer names the vault's folder");
      // A field the command does not take is refused, never ignored.
      for (const input of [{ template: "builtin-kanban" }, { vault: "x" }, { constructor: 1 }]) {
        await assertRejects(() => core.runCommand("vault.template.list", input));
      }
    });
    // Input that is no object is refused by name, as for every command.
    for (const input of [null, "x", 7, []]) {
      await assertRejects(() => core.runCommand("vault.template.list", input));
    }
    assertEquals(await templatesOf(core), before);
  });
});

Deno.test("templates: an agent whose scope names a vault that is not attached is refused by name", async () => {
  await withBoard(async (core) => {
    await assertRejects(() => core.runAgentCommand("vault.template.list", {}, "0@0"));
  });
});
