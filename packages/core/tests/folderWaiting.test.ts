/**
 * @module
 * The core tells the page when it has the system's folder window open to have a folder confirmed
 * (`folder.waiting`, #4047, ADR-0170), so the Export dialog can say it is waiting. `true` as the
 * window is asked for, `false` as it is gone, however it ends. Nothing is asked or kept differently
 * from before. Boundary: no window opened for a trusted folder, none where there is no dialog, one
 * pair of events for two windows open at once. Hostile: a dialog that fails, a canceled one, a page
 * choosing a folder itself, and an event that carries no folder or title.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { FOLDER_WAITING } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import type { AppEvent } from "../src/appCoreTypes.ts";
import { routeOf } from "../src/pageEventRoutes.ts";
import { FolderRefusal } from "../src/vaultStatus.ts";
import type { FolderChoice, FolderDialogPort } from "../src/folderDialogPort.ts";

/**
 * A folder dialog the test answers by hand: each request waits until `answer` or `fail` is called.
 */
function handDialog(available = true) {
  const waiting: {
    request: FolderChoice;
    answer: (folder: string | null) => void;
    fail: (reason: unknown) => void;
  }[] = [];
  const dialog: FolderDialogPort = {
    available,
    show: () => Promise.resolve(true),
    choose: (request) => new Promise((answer, fail) => waiting.push({ request, answer, fail })),
    save: (request) => Promise.resolve(join(request.startIn ?? "", request.fileName)),
  };
  return { dialog, waiting };
}

/**
 * Runs `run` with a core whose default location is `root/Documents`, its dialog `dialog`, two
 * folders outside it, and a log of every `folder.waiting` event; everything is removed afterwards.
 */
async function withCore(
  dialog: FolderDialogPort,
  run: (
    core: AppCore,
    folders: { readonly root: string; readonly one: string; readonly two: string },
    heard: AppEvent[],
  ) => Promise<void>,
): Promise<void> {
  // Two folders outside the default location, so each needs the person to confirm it.
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-waiting-" }));
  const one = join(root, "One");
  const two = join(root, "Two");
  await Deno.mkdir(one);
  await Deno.mkdir(two);
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      folderDialog: dialog,
    },
    () => newId(),
  );
  // Only the events this change adds, in the order the core sent them.
  const heard: AppEvent[] = [];
  const stop = core.listen((event) => {
    if (event.type === "folder.waiting") heard.push(event);
  });
  try {
    await run(core, { root, one, two }, heard);
  } finally {
    stop();
    await core.close().catch(() => {});
    await removeWithRetry(root);
  }
}

/**
 * Lets the core run on until `ready` holds, so a test reads the events after the dialog was asked.
 */
async function until(ready: () => boolean): Promise<void> {
  for (let turn = 0; turn < 200 && !ready(); turn++) {
    await new Promise((done) => setTimeout(done, 5));
  }
  assert(ready(), "the core reached the dialog");
}

Deno.test("folder waiting: the page is told while the window is open and when a folder is chosen", async () => {
  const { dialog, waiting } = handDialog();
  await withCore(dialog, async (core, { one }, heard) => {
    const making = core.createVault("Trip", one);
    await until(() => waiting.length === 1);
    assertEquals(heard, [{ type: "folder.waiting", waiting: true }]);
    waiting[0]?.answer(one);
    await making;
    assertEquals(heard, [
      { type: "folder.waiting", waiting: true },
      { type: "folder.waiting", waiting: false },
    ]);
    // What is asked is what was asked before: the folder and what it is for (ADR-0170).
    assertEquals(waiting[0]?.request, { title: "Choose where to make the vault", startIn: one });
  });
});

Deno.test("folder waiting: the words go back when the person closes the window", async () => {
  const { dialog, waiting } = handDialog();
  await withCore(dialog, async (core, { one }, heard) => {
    const making = core.createVault("Trip", one);
    await until(() => waiting.length === 1);
    waiting[0]?.answer(null);
    const refusal = await assertRejects(() => making, FolderRefusal);
    assertEquals(refusal.problem, "not_chosen");
    assertEquals(heard.map((event) => event.type === "folder.waiting" && event.waiting), [
      true,
      false,
    ]);
  });
});

Deno.test("folder waiting: hostile: a window that fails still ends the wait, and the failure is not hidden", async () => {
  const { dialog, waiting } = handDialog();
  await withCore(dialog, async (core, { one }, heard) => {
    const making = core.createVault("Trip", one);
    await until(() => waiting.length === 1);
    waiting[0]?.fail(new InvalidOperationError({ message: "the dialog worker stopped" }));
    await assertRejects(() => making, InvalidOperationError, "the dialog worker stopped");
    assertEquals(heard.map((event) => event.type === "folder.waiting" && event.waiting), [
      true,
      false,
    ]);
    // The next window starts the wait again: nothing was left counted.
    const again = core.createVault("Trip", one);
    await until(() => waiting.length === 2);
    assertEquals(heard.length, 3);
    waiting[1]?.answer(null);
    await assertRejects(() => again, FolderRefusal);
    assertEquals(heard.length, 4);
  });
});

Deno.test("folder waiting: boundary: two windows open at once are told as the first opens and the last closes", async () => {
  const { dialog, waiting } = handDialog();
  await withCore(dialog, async (core, { one, two }, heard) => {
    // Both refusals are listened for from the start. The two calls race to the dialog, so each
    // window is found by the folder it opened in and not by which came first (#4008).
    const first = assertRejects(() => core.createVault("Trip", one), FolderRefusal);
    const second = assertRejects(() => core.createVault("Work", two), FolderRefusal);
    await until(() => waiting.length === 2);
    assertEquals(heard.length, 1, "told once as the first opens");
    waiting.find((window) => window.request.startIn === one)?.answer(null);
    await first;
    assertEquals(heard.length, 1, "still waiting for the second");
    waiting.find((window) => window.request.startIn === two)?.answer(null);
    await second;
    assertEquals(heard.map((event) => event.type === "folder.waiting" && event.waiting), [
      true,
      false,
    ]);
  });
});

Deno.test("folder waiting: no window, no words: a trusted folder and a core with no dialog say nothing", async () => {
  const { dialog, waiting } = handDialog();
  await withCore(dialog, async (core, { root }, heard) => {
    // Inside the default location the person needs to confirm nothing (ADR-0170).
    await core.createVault("Trip", join(root, "Documents"));
    assertEquals(waiting, []);
    assertEquals(heard, []);
  });
  const none = handDialog(false);
  await withCore(none.dialog, async (core, { one }, heard) => {
    await core.createVault("Trip", one);
    assertEquals(none.waiting, []);
    assertEquals(heard, []);
  });
});

Deno.test("folder waiting: a folder the page chooses itself is not an export waiting", async () => {
  const { dialog, waiting } = handDialog();
  await withCore(dialog, async (core, { one }, heard) => {
    const choosing = core.chooseFolder({ title: "Browse", startIn: null });
    await until(() => waiting.length === 1);
    waiting[0]?.answer(one);
    assertEquals(await choosing, one);
    assertEquals(heard, []);
  });
});

Deno.test("folder waiting: hostile: the event carries no folder, title or text of the person's", async () => {
  const { dialog, waiting } = handDialog();
  await withCore(dialog, async (core, { one }, heard) => {
    const making = core.createVault("Private trip", one);
    await until(() => waiting.length === 1);
    waiting[0]?.answer(null);
    await assertRejects(() => making, FolderRefusal);
    for (const event of heard) {
      assertEquals(Object.keys(event).sort(), ["type", "waiting"]);
      assertEquals(JSON.stringify(event).includes("Private"), false);
      assertEquals(JSON.stringify(event).includes(one), false);
    }
  });
});

Deno.test("folder waiting: it goes to the app topic as the schema says, and nothing else fits it", () => {
  const routed = routeOf({ type: "folder.waiting", waiting: true });
  assertEquals(routed, { topic: "app", name: "folder.waiting", data: { waiting: true } });
  assert(check(FOLDER_WAITING, routed.data).ok);
  for (
    const bad of [
      {},
      { waiting: "yes" },
      { waiting: 1 },
      { waiting: null },
      { waiting: true, folder: "C:\\Secret" },
      { waiting: true, extra: 1 },
      { waiting: true, constructor: "x", extra: 1 },
    ]
  ) {
    assertEquals(check(FOLDER_WAITING, bad).ok, false, JSON.stringify(bad));
  }
});
