/**
 * @module
 * Showing a vault in a window of its own, from the core's side (#246, ADR-0269): the command
 * asks the host's window port for a vault on the recent list, the snapshot says which vaults other
 * windows hold, and opening a vault another window holds brings that window forward instead.
 * Hostile: vaults nobody listed, ids that are not ids, a host that reports nonsense, and a port
 * that refuses or never answers well.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import {
  WINDOW_REFUSAL_TEXT,
  WINDOW_REFUSALS,
  type WindowOutcome,
  type WindowPort,
} from "../src/windowPort.ts";

/**
 * The text at `path` of an answer, failing the test when there is none.
 */
function textOf(value: unknown, ...path: string[]): string {
  let at = value;
  for (const key of path) at = typeof at === "object" && at !== null ? Reflect.get(at, key) : null;
  if (typeof at !== "string") throw new Error(`no ${path.join(".")} in ${JSON.stringify(value)}`);
  return at;
}

/**
 * A window port that records what it is asked and answers what the test says.
 */
class RecordingWindows implements WindowPort {
  available = true;
  answer: WindowOutcome = { kind: "opened" };
  readonly asked: { vault: string; path: string }[] = [];
  openVault(vault: string, path: string): Promise<WindowOutcome> {
    this.asked.push({ vault, path });
    return Promise.resolve(this.answer);
  }
}

/**
 * Two vaults made in a temporary folder, with the second on screen, and a core that asks `windows`.
 */
async function withVaults(
  windows: WindowPort | undefined,
  run: (kit: {
    core: AppCore;
    first: { id: string; path: string };
    second: { id: string; path: string };
  }) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-windows-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      ...(windows === undefined ? {} : { windows }),
    },
    () => newId(),
  );
  try {
    // Each vault is made through the command the launcher runs, and shown in the window.
    const made = async (name: string) => {
      const answer = await core.runCommand("app.vault.create", { name, location: root });
      return { id: textOf(answer, "vault", "id"), path: textOf(answer, "vault", "path") };
    };
    const first = await made("Research");
    const second = await made("Personal");
    await run({ core, first, second });
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("open in window: the snapshot says whether a second window can open and what other windows hold", async () => {
  const windows = new RecordingWindows();
  await withVaults(windows, async ({ core, first }) => {
    assertEquals((await core.snapshot()).windows, { canOpen: false, elsewhere: [] });
    const heard: AppEvent[] = [];
    core.listen((event) => heard.push(event));
    core.windowsChanged({ canOpen: true, elsewhere: [first.id] });
    assertEquals((await core.snapshot()).windows, { canOpen: true, elsewhere: [first.id] });
    assertEquals(heard.filter((event) => event.type === "app.changed").length, 1);
    // The same word again changes nothing, so the page is not told twice.
    core.windowsChanged({ canOpen: true, elsewhere: [first.id] });
    assertEquals(heard.filter((event) => event.type === "app.changed").length, 1);
  });
});

Deno.test("open in window: a core with no windows never offers one", async () => {
  await withVaults(undefined, async ({ core, first }) => {
    core.windowsChanged({ canOpen: true, elsewhere: [] });
    assertEquals((await core.snapshot()).windows?.canOpen, false);
    await assertRejects(
      () => core.runCommand("app.vault.open_in_window", { vault: first.id }),
      Error,
      WINDOW_REFUSAL_TEXT.sessions_unavailable,
    );
  });
});

Deno.test("open in window: a vault on the recent list is asked of the host with its folder", async () => {
  const windows = new RecordingWindows();
  await withVaults(windows, async ({ core, first, second }) => {
    await core.runCommand("app.vault.open_in_window", { vault: first.id });
    assertEquals(windows.asked, [{ vault: first.id, path: first.path }]);
    // The vault on screen here is already in this window: nothing is asked.
    await core.runCommand("app.vault.open_in_window", { vault: second.id });
    assertEquals(windows.asked.length, 1);
    assertEquals(core.openVaultId, second.id, "the window keeps its vault");
  });
});

Deno.test("open in window: a refusal reaches the person as its fixed reason", async () => {
  const windows = new RecordingWindows();
  await withVaults(windows, async ({ core, first }) => {
    for (const reason of WINDOW_REFUSALS) {
      windows.answer = { kind: "refused", reason };
      await assertRejects(
        () => core.runCommand("app.vault.open_in_window", { vault: first.id }),
        Error,
        WINDOW_REFUSAL_TEXT[reason],
      );
    }
    windows.answer = { kind: "focused" };
    await core.runCommand("app.vault.open_in_window", { vault: first.id });
  });
});

Deno.test("open in window: hostile: only a vault the person knows is asked of the host", async () => {
  const windows = new RecordingWindows();
  await withVaults(windows, async ({ core, first }) => {
    // The command's input is read first: anything that is not a vault id is refused there.
    const notIds = [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
      first.path,
      `${first.id}\u200B`,
      first.id.toLowerCase(),
    ];
    await expectPrototypeUntouched(async () => {
      for (const vault of notIds) {
        await assertRejects(() => core.runCommand("app.vault.open_in_window", { vault }), Error);
      }
      // A well formed id nobody listed is refused by name, and so is the method called directly.
      const unlisted = "00000000000000000000000000";
      await assertRejects(
        () => core.runCommand("app.vault.open_in_window", { vault: unlisted }),
        Error,
        WINDOW_REFUSAL_TEXT.unknown_vault,
      );
      for (const vault of notIds) {
        await assertRejects(
          () => core.openInWindow(vault),
          Error,
          WINDOW_REFUSAL_TEXT.unknown_vault,
        );
      }
    });
    assertEquals(windows.asked, []);
  });
});

Deno.test("open in window: opening a vault another window holds brings that window forward", async () => {
  const windows = new RecordingWindows();
  windows.answer = { kind: "focused" };
  await withVaults(windows, async ({ core, first, second }) => {
    core.windowsChanged({ canOpen: true, elsewhere: [first.id] });
    const shown = await core.runCommand("app.vault.open", { path: first.path });
    assertEquals(windows.asked, [{ vault: first.id, path: first.path }]);
    assertEquals(core.openVaultId, second.id, "this window did not take the vault");
    assertEquals(textOf(shown, "vault", "id"), second.id);
    // The same folder spelled another way (a trailing separator) is the same vault.
    await core.runCommand("app.vault.open", { path: `${first.path}/` });
    assertEquals(windows.asked.length, 2);
    // A vault no window holds opens here as it always did.
    core.windowsChanged({ canOpen: true, elsewhere: [] });
    await core.runCommand("app.vault.open", { path: first.path });
    assertEquals(core.openVaultId, first.id);
    assertEquals(windows.asked.length, 2);
  });
});

Deno.test("open in window: hostile: what the host reports is read, not trusted", async () => {
  await withVaults(new RecordingWindows(), async ({ core, first }) => {
    const nonsense: unknown[] = [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
      7,
      null,
      {},
      ["nested"],
      "0".repeat(26),
      first.id.toLowerCase(),
    ];
    await expectPrototypeUntouched(() => {
      core.windowsChanged({ canOpen: true, elsewhere: nonsense });
    });
    // Only the well formed id stays in, and "0".repeat(26) is a well formed id.
    assertEquals((await core.snapshot()).windows?.elsewhere, ["0".repeat(26)]);
    // Many ids are cut at sixteen, each once.
    const many = Array.from(
      { length: 40 },
      (_, at) => `${"0".repeat(24)}${String(at % 20).padStart(2, "0")}`,
    );
    core.windowsChanged({ canOpen: true, elsewhere: many });
    const kept = (await core.snapshot()).windows?.elsewhere ?? [];
    assert(kept.length <= 16);
    assertEquals(new Set(kept).size, kept.length);
    // A host that says nothing is believed: no vault is open elsewhere.
    core.windowsChanged({ canOpen: false, elsewhere: [] });
    assertEquals((await core.snapshot()).windows, { canOpen: false, elsewhere: [] });
  });
});

Deno.test("open in window: showing a vault tells the host which vault the window holds", async () => {
  await withVaults(new RecordingWindows(), async ({ core, first, second }) => {
    const heard: AppEvent[] = [];
    core.listen((event) => heard.push(event));
    await core.runCommand("app.vault.open", { path: first.path });
    assertEquals(heard.filter((event) => event.type === "vault.shown"), [
      { type: "vault.shown", id: first.id },
    ]);
    await core.runCommand("app.vault.open", { path: second.path });
    assertEquals(heard.filter((event) => event.type === "vault.shown").length, 2);
  });
});
