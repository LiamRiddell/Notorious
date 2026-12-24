/**
 * @module
 * The Solve switch (#1564, ADR-0357): with Solve off no note is worked out, no result reaches the
 * page and a note's editor is offered no words and no colors; turning it on works out every open
 * note and turning it off clears the results the page shows, the notes' stored text unchanged
 * across toggles and while typing; the public build starts with it off; and Solve offers agents no
 * tool, so a call naming one is refused honestly.
 */
// Every plugin owns its commands and kinds in its own model entry, joined as the app joins them.
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { delay } from "@notorious/common";
import { PluginHost, pluginOfCommand } from "@notorious/plugins";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import { SolvePlugin } from "../src/solvePlugin.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * A pool that records what it was asked and answers a fixed result.
 */
function recordingPool() {
  const asked: string[] = [];
  return {
    asked,
    pool: {
      work: (note: string) => {
        asked.push(`work ${note}`);
        return Promise.resolve({ lines: [{ line: 0, text: "48", error: false }] });
      },
      prioritize: (note: string) => void asked.push(`prioritize ${note}`),
    },
  };
}

Deno.test("the gate sends nothing to Solve while it is off, and passes work through while it is on", async () => {
  // Solve ships on in the alpha (ADR-0424); this device turned it off in Labs.
  const host = new PluginHost({ stored: new Map([["solve", false]]) });
  assert(new PluginHost().isEnabled("solve"), "a public build starts with Solve on");
  const { asked, pool } = recordingPool();
  const solve = new SolvePlugin(() => pool, () => host);
  assertFalse(solve.isOn(), "turned off, Solve is off");
  assertEquals(await solve.work("n1", "12 * 4", "typing"), null);
  solve.prioritize("n1", "visible");
  assertEquals(asked, [], "nothing reached a Solve worker");
  host.set("solve", true);
  assert(solve.isOn());
  assertEquals((await solve.work("n1", "12 * 4", "typing"))?.lines.length, 1);
  solve.prioritize("n1", "visible");
  assertEquals(asked, ["work n1", "prioritize n1"]);
  assert(new SolvePlugin(() => pool, () => undefined).isOn(), "no host reads as every plugin on");
});

/**
 * A core of the public build with a vault and a board holding a note, its events kept.
 */
async function withNote(
  body: (core: AppCore, board: string, events: AppEvent[]) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-solve-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginDefaults: "public",
    },
    () => newId(),
  );
  // Every event the core sends the page is kept, for the results it says.
  const events: AppEvent[] = [];
  core.listen((event) => void events.push(event));
  try {
    // A vault, a board in it and one note, read back by the core's own view.
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const board = present((await boardInProject(core, "Trip")).board, "Trip");
    const note = { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 160, text: "12 * 4" };
    const added = await core.run(
      board,
      [{ command: "board.block.add", input: { block: note } }],
      null,
    );
    assert(added.ok, JSON.stringify(added));
    await until(async () => (await core.openBoard(board)).blocks.length === 1);
    await body(core, board, events);
  } finally {
    await core.close();
    await removeWithRetry(join(root));
  }
}

/**
 * Waits until `ready` answers true, for at most five seconds.
 */
async function until(ready: () => Promise<boolean> | boolean): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    if (await ready()) return;
    await delay(50);
  }
  assert(false, "timed out");
}

/**
 * The lines of the last results the page was told for note `n1`.
 */
function lastResults(events: readonly AppEvent[]): number | null {
  const told = events.filter((event) => event.type === "board.results");
  const last = told.at(-1);
  return last === undefined || last.type !== "board.results" ? null : last.results.lines.length;
}

Deno.test("with Solve off a note shows no results and its editor is offered nothing; on and off follow the switch", async () => {
  await withNote(async (core, board, events) => {
    // Solve ships on (ADR-0424), so it is turned off first, and what it had worked out goes.
    await until(() => (lastResults(events) ?? 0) > 0);
    await core.runCommand("app.plugin.set", { name: "solve", value: "off" });
    await until(() => lastResults(events) === 0);
    // Off: nothing worked out, nothing offered while typing.
    await delay(200);
    assertEquals(lastResults(events), 0);
    assertEquals((await core.openBoard(board)).results, []);
    const typing = { board, note: "n1", line: 0, text: "12 * 4", at: 6 };
    assertEquals((await core.suggest(typing)).words.length, 0);
    // On: the open note is worked out at once.
    await core.runCommand("app.plugin.set", { name: "solve", value: "on" });
    await until(() => (lastResults(events) ?? 0) > 0);
    // Off again: the page is told the note has no results.
    await core.runCommand("app.plugin.set", { name: "solve", value: "off" });
    await until(() => lastResults(events) === 0);
    assertEquals((await core.openBoard(board)).results, []);
    const stored = (await core.openBoard(board)).blocks[0];
    assertEquals(stored?.text, "12 * 4", "the stored text is unchanged");
  });
});

Deno.test("toggling Solve mid-typing keeps every typed word and the stored text", async () => {
  await withNote(async (core, board) => {
    for (let step = 0; step < 6; step++) {
      const value = step % 2 === 0 ? "on" : "off";
      const typed = core.run(board, [{
        command: "board.text.insert",
        input: { id: "n1", at: 6 + step, text: String(step) },
      }], null);
      await core.runCommand("app.plugin.set", { name: "solve", value });
      assert((await typed).ok);
    }
    await until(async () => (await core.openBoard(board)).blocks[0]?.text === "12 * 4012345");
  });
});

Deno.test("Solve offers agents no tool: none is registered, and a call naming one is refused", async () => {
  await withNote(async (core) => {
    for (const value of ["on", "off"]) {
      await core.runCommand("app.plugin.set", { name: "solve", value });
      assertFalse(
        core.commands.list().some((command) => pluginOfCommand(command.name) === "solve"),
      );
      await assertRejects(() => core.runCommand("app.solve.run", {}));
    }
  });
});

Deno.test("an agent's note read is worked out through the same gate: nothing while Solve is off, results while it is on", async () => {
  await withNote(async (core, board, events) => {
    // Off in Labs: the worker is not asked, the answer is none.
    await core.runCommand("app.plugin.set", { name: "solve", value: "off" });
    const asked = (text: string) => core.agentSolve(board, [{ id: "n1", text }]);
    assertEquals(await asked("12 * 4"), new Map());
    await core.runCommand("app.plugin.set", { name: "solve", value: "on" });
    await until(() => (lastResults(events) ?? 0) > 0);
    // On: the text the person's card shows is answered as the card has it, and another text of the
    // same note is worked out apart from the person's own copy.
    assertEquals((await asked("12 * 4")).get("n1")?.lines[0]?.text, "48");
    const other = await asked("12 * 5\nsecond line = 3 m + 4 m");
    assertEquals(other.get("n1")?.lines[0]?.text, "60");
    // Hostile text is only text: the answer is lines or none, never a crash.
    const hostile = (await asked("<script>alert(1)</script>\n__proto__ = 1")).get("n1");
    assert(hostile === undefined || Array.isArray(hostile.lines));
    // The person's own results are untouched by the agent's read.
    assert((lastResults(events) ?? 0) > 0);
  });
});
