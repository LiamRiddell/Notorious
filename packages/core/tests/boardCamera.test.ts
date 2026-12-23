/**
 * Where each board was last viewed on this device (app-flows.md, "Restoring the last session"):
 * the page saves the view with `app.board.camera.save` and reads it back with
 * `app.board.camera.read`, a restart keeps it, and anything kept that is not a camera reads as
 * none. A board the open vault does not hold is never kept.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import {
  type AppState,
  AppStateError,
  CachedAppState,
  MemoryAppState,
  newId,
} from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { cameraKey, MAX_CAMERA_LENGTH, readCamera, writeCamera } from "../src/boardCamera.ts";

/**
 * A core on `appState` with the vault in `root` open, closed after `run`.
 */
async function withCore(
  appState: AppState,
  root: string,
  run: (core: AppCore) => Promise<void>,
): Promise<void> {
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: root },
    () => newId(),
  );
  try {
    await run(core);
  } finally {
    await core.close();
  }
}

/**
 * A new board's document id.
 */
async function newBoard(core: AppCore, name: string): Promise<string> {
  await runBoardCommand(core, { name });
  const entry = (await core.snapshot()).entries.find((item) => item.name === name);
  return entry?.documentId ?? "";
}

/**
 * A temporary vault folder, removed after `run`.
 */
async function inTemporaryRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-camera-" }));
  try {
    await run(root);
  } finally {
    await removeWithRetry(root);
  }
}

Deno.test("board camera: saved, then read back after a restart", async () => {
  await inTemporaryRoot(async (root) => {
    const appState = new MemoryAppState();
    let plan = "";
    const camera = { x: 1234.5, y: -987.25, zoom: 0.375 };
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      plan = await newBoard(core, "Plan");
      assertEquals(await core.runCommand("app.board.camera.read", { board: plan }), {
        camera: null,
      });
      assertEquals(await core.runCommand("app.board.camera.save", { board: plan, camera }), {
        saved: true,
      });
    });
    await withCore(appState, root, async (core) => {
      await core.reopenLast();
      assertEquals(await core.runCommand("app.board.camera.read", { board: plan }), { camera });
    });
  });
});

Deno.test("board camera: each board keeps its own, and the last save wins", async () => {
  await inTemporaryRoot(async (root) => {
    await withCore(new MemoryAppState(), root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const plan = await newBoard(core, "Plan");
      const budget = await newBoard(core, "Budget");
      // Plan is saved twice, Budget once.
      await core.runCommand("app.board.camera.save", {
        board: plan,
        camera: { x: 1, y: 2, zoom: 1 },
      });
      await core.runCommand("app.board.camera.save", {
        board: plan,
        camera: { x: 3, y: 4, zoom: 2 },
      });
      await core.runCommand("app.board.camera.save", {
        board: budget,
        camera: { x: -5, y: -6, zoom: 0.5 },
      });
      // Each reads back its own, Plan its second.
      assertEquals(await core.runCommand("app.board.camera.read", { board: plan }), {
        camera: { x: 3, y: 4, zoom: 2 },
      });
      assertEquals(await core.runCommand("app.board.camera.read", { board: budget }), {
        camera: { x: -5, y: -6, zoom: 0.5 },
      });
    });
  });
});

Deno.test("board camera: a board the vault does not hold, or no vault, keeps nothing", async () => {
  await inTemporaryRoot(async (root) => {
    const appState = new MemoryAppState();
    await withCore(appState, root, async (core) => {
      const stranger = "01JB8Q00000000000000000NNE";
      const camera = { x: 0, y: 0, zoom: 1 };
      // No vault open.
      assertEquals(await core.runCommand("app.board.camera.save", { board: stranger, camera }), {
        saved: false,
      });
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      assertEquals(await core.runCommand("app.board.camera.save", { board: stranger, camera }), {
        saved: false,
      });
      assertEquals(await appState.getSetting(cameraKey(stranger)), undefined);
      assertEquals(await core.runCommand("app.board.camera.read", { board: stranger }), {
        camera: null,
      });
    });
  });
});

Deno.test("board camera: hostile input is refused before anything is kept", async () => {
  await inTemporaryRoot(async (root) => {
    await withCore(new MemoryAppState(), root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const plan = await newBoard(core, "Plan");
      // Cameras that are not three finite numbers in range.
      const cameras: unknown[] = [
        { x: Number.NaN, y: 0, zoom: 1 },
        { x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 },
        { x: 1e308, y: 0, zoom: 1 },
        { x: 0, y: 0, zoom: 0 },
        { x: 0, y: 0, zoom: -1 },
        { x: 0, y: 0, zoom: 1e308 },
        { x: "0", y: 0, zoom: 1 },
        { x: 0, y: 0 },
        null,
        [0, 0, 1],
        "<script>alert(1)</script>",
      ];
      for (const camera of cameras) {
        await assertRejects(() =>
          core.runCommand("app.board.camera.save", { board: plan, camera })
        );
      }
      // Board ids that are not one, prototype words among them, for saving and reading alike.
      const boards: unknown[] = [
        "",
        "plan",
        "01jb8q00000000000000000nne",
        "x".repeat(27),
        3,
        ...PROTOTYPE_WORDS,
      ];
      for (const board of boards) {
        await expectPrototypeUntouched(() =>
          assertRejects(() =>
            core.runCommand("app.board.camera.save", {
              board,
              camera: { x: 0, y: 0, zoom: 1 },
            })
          )
        );
        await expectPrototypeUntouched(() =>
          assertRejects(() => core.runCommand("app.board.camera.read", { board }))
        );
      }
      // Nothing was kept.
      assertEquals(await core.runCommand("app.board.camera.read", { board: plan }), {
        camera: null,
      });
    });
  });
});

Deno.test("board camera: a corrupt kept camera reads as none", async () => {
  await inTemporaryRoot(async (root) => {
    const appState = new MemoryAppState();
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const plan = await newBoard(core, "Plan");
      // Whatever app state holds for the board, written past the core, reads as no camera.
      const corrupt: (string | number | boolean | null)[] = [
        "not json",
        '{"x":1,"y":2}',
        '{"x":"1","y":2,"zoom":1}',
        '{"x":1e999,"y":2,"zoom":1}',
        '{"x":1,"y":2,"zoom":0}',
        "[1,2,1]",
        `{"x":1,"y":2,"zoom":1,"pad":"${"x".repeat(MAX_CAMERA_LENGTH)}"}`,
        42,
        true,
        null,
      ];
      for (const value of corrupt) {
        await appState.setSetting(cameraKey(plan), value);
        assertEquals(await core.runCommand("app.board.camera.read", { board: plan }), {
          camera: null,
        });
      }
    });
  });
});

Deno.test("board camera: the kept form round trips, and anything extra reads as none", () => {
  const camera = { x: -0.5, y: 1e9, zoom: 4 };
  assertEquals(readCamera(writeCamera(camera)), camera);
  assertEquals(readCamera('{"x":1,"y":2,"zoom":1,"extra":true}'), null);
  assertEquals(readCamera('{"x":1,"y":2,"zoom":1,"__proto__":{"polluted":true}}'), null);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
  assertEquals(readCamera(undefined), null);
  assertEquals(cameraKey("01JB8Q00000000000000000NNE"), "boardCamera.b01jb8q00000000000000000nne");
});

/**
 * App state whose writes wait on a gate once it is set, as a state file's commit waits on the
 * disk (#1469).
 */
class SlowCommits extends MemoryAppState {
  commit: Promise<void> | null = null;
  fail = false;

  override async setSetting(key: string, value: string | number | boolean | null): Promise<void> {
    const fails = this.fail;
    await this.commit;
    if (fails) throw new AppStateError("the disk is full");
    await super.setSetting(key, value);
  }
}

Deno.test("board camera: a switch reads the camera just saved without waiting for the disk", async () => {
  await inTemporaryRoot(async (root) => {
    const store = new SlowCommits();
    await withCore(new CachedAppState(store), root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const plan = await newBoard(core, "Plan");
      const camera = { x: 10, y: -20, zoom: 2 };
      // The commit of the camera the person leaves behind is slow: about 100 ms on the built app.
      const commit = Promise.withResolvers<void>();
      store.commit = commit.promise;
      const saving = core.runCommand("app.board.camera.save", { board: plan, camera });
      // The board's open asks for its camera before it follows the board: with the commit still
      // shut, this read would never end if it waited behind it.
      assertEquals(await core.runCommand("app.board.camera.read", { board: plan }), { camera });
      commit.resolve();
      assertEquals(await saving, { saved: true });
      assertEquals(await store.getSetting(cameraKey(plan)), writeCamera(camera));
    });
  });
});

Deno.test("board camera: a camera whose save failed is not read back as kept", async () => {
  await inTemporaryRoot(async (root) => {
    const store = new SlowCommits();
    await withCore(new CachedAppState(store), root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const plan = await newBoard(core, "Plan");
      store.fail = true;
      await assertRejects(() =>
        core.runCommand("app.board.camera.save", { board: plan, camera: { x: 1, y: 2, zoom: 1 } })
      );
      store.fail = false;
      assertEquals(await core.runCommand("app.board.camera.read", { board: plan }), {
        camera: null,
      });
    });
  });
});
