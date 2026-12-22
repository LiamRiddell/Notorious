import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { HotAnnouncer } from "../hotAnnouncer.ts";
import { HotPatches, watchHot } from "../hotChannel.ts";
import { type HotEntry } from "../hotEvents.ts";
import { writeHotEntry } from "../hotPatch.ts";
import { LiveChannel } from "../liveChannel.ts";

/**
 * Waits `milliseconds`.
 */
function pause(milliseconds: number): Promise<void> {
  return new Promise((done) => setTimeout(done, milliseconds));
}

/**
 * An announcer whose patches take `delays` (by file name) and whose writes are recorded; a file
 * whose name ends in `.ts` is not a component, so its entry is a refusal.
 */
function recordingAnnouncer(
  delays: Record<string, number>,
  failing: ReadonlySet<string> = new Set(),
) {
  const written: HotEntry[] = [];
  const announcer = new HotAnnouncer({
    patch: async (file, id) => {
      await pause(delays[file] ?? 0);
      if (failing.has(file)) throw new RangeError("the compiler stopped");
      return file.endsWith(".tsx")
        ? { version: 1, id, covers: true, file, code: `// ${file}` }
        : { version: 1, id, covers: false, message: "not a component file" };
    },
    refresh: () => Promise.resolve(),
    write: (entry) => {
      written.push(entry);
      return Promise.resolve();
    },
  }, 100);
  return { announcer, written };
}

Deno.test("hot announcer: a slow compile is written before the quick save after it", async () => {
  const { announcer, written } = recordingAnnouncer({ "slow.tsx": 120 });
  // The component's compile is still running when the plain script is saved.
  const first = announcer.announce(["slow.tsx"]);
  const second = announcer.announce(["plain.ts"]);
  await Promise.all([first, second]);
  assertEquals(written.map((entry) => entry.id), [101, 102]);
  assertEquals(written.map((entry) => entry.covers), [true, false]);
  // The server told both, in order, reloads for the build that holds the plain script.
  const patches = new HotPatches();
  for (const entry of written) patches.accept(entry);
  assertEquals(patches.takeCovered(), false);
});

Deno.test("hot covered: only a build whose every change was patched skips the reload, and once", () => {
  const patches = new HotPatches();
  const patch = (id: number): HotEntry => ({
    version: 1,
    id,
    covers: true,
    file: "f.tsx",
    code: "c",
  });
  const refusal = (id: number): HotEntry => ({ version: 1, id, covers: false, message: "no" });
  patches.accept(patch(1));
  patches.accept(patch(2));
  assertEquals(patches.takeCovered(), true);
  assertEquals(patches.takeCovered(), false);
  // A refusal anywhere in the window, first or last, makes the build reload.
  patches.accept(refusal(3));
  patches.accept(patch(4));
  assertEquals(patches.takeCovered(), false);
  patches.accept(patch(5));
  patches.accept(refusal(6));
  assertEquals(patches.takeCovered(), false);
  // And the window starts over after it.
  patches.accept(patch(7));
  assertEquals(patches.takeCovered(), true);
});

Deno.test("hot announcer: fault injection, a compile that throws is told as a reload and the next burst still runs", async () => {
  const { announcer, written } = recordingAnnouncer({}, new Set(["broken.tsx"]));
  await announcer.announce(["broken.tsx"]);
  await announcer.announce(["fine.tsx"]);
  assertEquals(written.length, 2);
  assertEquals(written[0]?.covers, false);
  assertEquals(written[0]?.message, "the patch could not be made");
  assertEquals(written[0]?.id, 101);
  assertEquals(written[1]?.covers, true);
});

Deno.test("hot announcer: fault injection, a write that throws is logged and the chain goes on", async () => {
  const written: HotEntry[] = [];
  let writes = 0;
  const announcer = new HotAnnouncer({
    patch: (file, id) => Promise.resolve({ version: 1, id, covers: true, file, code: "c" }),
    refresh: () => Promise.resolve(),
    write: (entry) => {
      writes += 1;
      // The first two writes (the patch, then its refusal) fail; the third works.
      if (writes <= 2) return Promise.reject(new RangeError("the disk is full"));
      written.push(entry);
      return Promise.resolve();
    },
  }, 0);
  await announcer.announce(["a.tsx"]);
  await announcer.announce(["b.tsx"]);
  assertEquals(written.map((entry) => entry.id), [2]);
});

Deno.test("hot announcer: a burst of several files refreshes what the page runs and is a refusal", async () => {
  const refreshed: (readonly string[])[] = [];
  const written: HotEntry[] = [];
  const announcer = new HotAnnouncer({
    patch: () => Promise.reject(new RangeError("not asked")),
    refresh: (files) => {
      refreshed.push(files);
      return Promise.resolve();
    },
    write: (entry) => {
      written.push(entry);
      return Promise.resolve();
    },
  }, 0);
  await announcer.announce(["a.tsx", "b.tsx"]);
  await announcer.announce([]);
  assertEquals(refreshed, [["a.tsx", "b.tsx"], []]);
  assertEquals(written.map((entry) => entry.covers), [false, false]);
  assertStringIncludes(written[0]?.message ?? "", "more than one");
});

Deno.test("hot channel: an id that skips one is told as a reload, since a patch was missed", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-hotgap-" });
  const hotPath = join(folder, "page.hot.json");
  const channel = new LiveChannel("b1");
  const response = channel.connect();
  const patches = new HotPatches();
  const stop = watchHot(hotPath, channel, patches);
  try {
    const reader = response.body?.getReader();
    assert(reader !== undefined);
    const decoder = new TextDecoder();
    let text = "";
    const readUntil = async (word: string) => {
      const deadline = Date.now() + 5_000;
      while (!text.includes(word) && Date.now() < deadline) {
        const chunk = await reader.read();
        if (chunk.done) break;
        text += decoder.decode(chunk.value);
      }
      assertStringIncludes(text, word);
    };
    await writeHotEntry(hotPath, { version: 1, id: 20, covers: true, file: "f.tsx", code: "a" });
    await readUntil('"patch"');
    // Entry 21 was overwritten before it was read; 22 stands for nothing.
    await writeHotEntry(hotPath, { version: 1, id: 22, covers: true, file: "g.tsx", code: "b" });
    await readUntil("faster than patches");
    assertEquals(patches.get(22), undefined);
    assertEquals(patches.takeCovered(), false);
    reader.releaseLock();
  } finally {
    stop();
    channel.close();
    await Deno.remove(folder, { recursive: true });
  }
});
