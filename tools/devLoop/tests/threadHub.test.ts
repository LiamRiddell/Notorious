import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { ArgumentError } from "@notorious/validation/errors";
import { ThreadHub } from "../threadHub.ts";

const [FIRST_THREAD, SECOND_THREAD, THIRD_THREAD] = [
  "fb-aaaaaa11-aaaaaa",
  "fb-bbbbbb22-bbbbbb",
  "fb-cccccc33-cccccc",
];

function edit(file: string): string {
  const block = { type: "tool_use", name: "Edit", input: { file_path: file } };
  return JSON.stringify({ type: "assistant", message: { content: [block] } });
}

async function inFolder(
  body: (folder: string, told: string[], hub: ThreadHub) => Promise<void> | void,
) {
  const folder = await Deno.makeTempDir({ prefix: "devloop-hub-" });
  try {
    const told: string[] = [];
    const hub = new ThreadHub({
      folder,
      root: folder,
      tell: (thread, words) => {
        told.push(`${thread}: ${words}`);
        return Promise.resolve();
      },
      nameOf: (thread) => Promise.resolve(`thread ${thread.slice(3, 4)}`),
    });
    await body(folder, told, hub);
    // `observe` writes the lease file without waiting, so the hub ends before the folder goes.
    await hub.close();
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

const settle = () => new Promise((done) => setTimeout(done, 50));

Deno.test("hub: settingsFor writes a file for a real thread id and refuses an id that is not one", async () => {
  await inFolder(async (folder, _told, hub) => {
    // A real id gets a settings file that names it.
    const path = await hub.settingsFor(FIRST_THREAD);
    assert(path.endsWith(`devloop.${FIRST_THREAD}.settings.json`));
    assert((await Deno.readTextFile(path)).includes(FIRST_THREAD));
    for (
      const hostile of [
        "",
        "../x",
        "fb-1",
        "a b",
        `${FIRST_THREAD}"; rm -rf /`,
        "fb-aaaaaa11-aaaaaa\n",
        "__proto__",
      ]
    ) {
      await assertRejects(
        () => hub.settingsFor(hostile),
        ArgumentError,
        "",
        JSON.stringify(hostile),
      );
    }
    assertEquals(
      [...Deno.readDirSync(folder)].filter((entry) => entry.name.startsWith("devloop.")).length,
      1,
    );
  });
});

Deno.test("hub: open removes the thread settings a dead loop left, and nothing else", async () => {
  await inFolder(async (folder, _told, hub) => {
    await Deno.writeTextFile(join(folder, `devloop.${SECOND_THREAD}.settings.json`), "{}");
    await Deno.writeTextFile(join(folder, "devloop.settings.json"), "{}");
    await Deno.writeTextFile(join(folder, "notes.json"), "{}");
    await hub.open();
    const names = [...Deno.readDirSync(folder)].map((entry) => entry.name).sort();
    assertEquals(names, ["devloop.settings.json", "leases.json", "notes.json"]);
  });
});

Deno.test("hub: a waiting thread is told who holds which file, again when the holder changes, and a loop is refused with words", async () => {
  await inFolder(async (_folder, told, hub) => {
    await hub.open();
    hub.observe(FIRST_THREAD, edit("x.ts"));
    hub.observe(THIRD_THREAD, edit("z.ts"));
    hub.observe(SECOND_THREAD, edit("x.ts"));
    hub.observe(SECOND_THREAD, edit("z.ts"));
    hub.observe(THIRD_THREAD, edit("x.ts"));
    await settle();
    assert(
      told.some((line) =>
        line.startsWith(`${SECOND_THREAD}: Waiting for thread a to finish with x.ts`)
      ),
    );
    // A finishes: x.ts goes to B; C's wait for x.ts would now close a loop and is refused.
    await hub.release(FIRST_THREAD);
    await settle();
    assert(
      told.some((line) =>
        line.startsWith(`${THIRD_THREAD}: I cannot edit x.ts while thread b holds it`)
      ),
    );
    assert(told.some((line) => line.startsWith(`${SECOND_THREAD}: thread a is done with x.ts`)));
    // B still waits for z.ts, held by C: told why, with the holder named.
    assert(
      told.some((line) =>
        line.startsWith(`${SECOND_THREAD}: Waiting for thread c to finish with z.ts`)
      ),
    );
    await hub.release(THIRD_THREAD);
    await settle();
    assert(told.some((line) => line.startsWith(`${SECOND_THREAD}: thread c is done with z.ts`)));
    assertEquals(hub.heldFiles(), new Set(["x.ts", "z.ts"]));
    await hub.release(SECOND_THREAD);
    assertEquals(hub.heldFiles().size, 0);
  });
});

Deno.test("hub: a formatter command asks for the lease of the files it rewrites", async () => {
  await inFolder((_folder, _told, hub) => {
    const bash = JSON.stringify({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", name: "Bash", input: { command: "deno fmt p.ts q.ts" } }],
      },
    });
    hub.observe(FIRST_THREAD, bash);
    assertEquals(hub.heldFiles(), new Set(["p.ts", "q.ts"]));
    hub.observe(SECOND_THREAD, edit("p.ts"));
    assertEquals(hub.leases.holderOf("p.ts"), FIRST_THREAD);
  });
});

Deno.test("hub: close waits for the lease file write an observed edit started, so the folder can go", async () => {
  const folder = await Deno.makeTempDir({ prefix: "devloop-hub-" });
  try {
    const hub = new ThreadHub({
      folder,
      root: folder,
      tell: () => Promise.resolve(),
      nameOf: () => Promise.resolve("thread a"),
    });
    hub.observe(FIRST_THREAD, edit("p.ts"));
    await hub.close();
    // Nothing is left half written, and the table the edit asked for is on disk.
    const names: string[] = [];
    for await (const entry of Deno.readDir(folder)) names.push(entry.name);
    assertEquals(names, ["leases.json"]);
    assert((await Deno.readTextFile(join(folder, "leases.json"))).includes(FIRST_THREAD));
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
