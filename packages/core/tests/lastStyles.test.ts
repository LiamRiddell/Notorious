/**
 * @module
 * The last style a person used for each kind on a board (#200, ADR-0195): remembered with
 * `app.board.style.remember`, which replaces the kind's style whole, read back after a restart,
 * forgotten with `.forget`; each board keeps its own, in the app data folder and never in the
 * vault folder; two windows remembering at once both keep theirs; a board the vault does not
 * hold keeps nothing; and a corrupt, oversized or hostile value reads as none.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import {
  lastStylesKey,
  MAX_LAST_STYLES_LENGTH,
  readLastStyles,
  withLastStyle,
  withoutLastStyle,
} from "../src/lastStyles.ts";

/**
 * A core on `appState` with the vault in `root` open, closed after `run`.
 */
async function withCore(
  appState: MemoryAppState,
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
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-last-style-" }));
  try {
    await run(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Every file under `folder`'s text, joined.
 */
async function folderText(folder: string): Promise<string> {
  let all = "";
  for await (const entry of Deno.readDir(folder)) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory) all += await folderText(path);
    else if (entry.isFile) all += new TextDecoder().decode(await Deno.readFile(path));
  }
  return all;
}

Deno.test("last styles: remembered per kind and board, read after a restart, never in the vault", async () => {
  await inTemporaryRoot(async (root) => {
    const appState = new MemoryAppState();
    let plan = "";
    let budget = "";
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      plan = await newBoard(core, "Plan");
      budget = await newBoard(core, "Budget");
      assertEquals(await core.runCommand("app.board.style.read", { board: plan }), { styles: {} });
      await core.runCommand("app.board.style.remember", {
        board: plan,
        kind: "sticky",
        style: { fill: "pink" },
      });
      // A remember replaces the kind's style whole.
      const answered = await core.runCommand("app.board.style.remember", {
        board: plan,
        kind: "connector",
        style: { stroke: "dashed", width: 4, color: "red", shape: "elbowed" },
      });
      assertEquals(answered, {
        styles: {
          sticky: { fill: "pink" },
          connector: { stroke: "dashed", width: 4, color: "red", shape: "elbowed" },
        },
      });
    });
    await withCore(appState, root, async (core) => {
      await core.reopenLast();
      const read = await core.runCommand("app.board.style.read", { board: plan });
      assertEquals(read, {
        styles: {
          sticky: { fill: "pink" },
          connector: { stroke: "dashed", width: 4, color: "red", shape: "elbowed" },
        },
      });
      // Another board keeps its own: none yet.
      assertEquals(await core.runCommand("app.board.style.read", { board: budget }), {
        styles: {},
      });
      await core.runCommand("app.board.style.forget", { board: plan, kind: "sticky" });
      const left = await core.runCommand("app.board.style.read", { board: plan });
      assert("styles" in left && !Object.hasOwn(left.styles, "sticky"));
    });
    // The vault folder holds none of it.
    assert(!(await folderText(root)).includes("dashed"));
  });
});

Deno.test("last styles: two windows remembering at once both keep theirs", async () => {
  await inTemporaryRoot(async (root) => {
    await withCore(new MemoryAppState(), root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const plan = await newBoard(core, "Plan");
      await Promise.all([
        core.runCommand("app.board.style.remember", {
          board: plan,
          kind: "sticky",
          style: { fill: "pink" },
        }),
        core.runCommand("app.board.style.remember", {
          board: plan,
          kind: "shape",
          style: { borderStyle: "dashed", borderWidth: 4 },
        }),
      ]);
      const read = await core.runCommand("app.board.style.read", { board: plan });
      assertEquals(read, {
        styles: { sticky: { fill: "pink" }, shape: { borderStyle: "dashed", borderWidth: 4 } },
      });
    });
  });
});

Deno.test("hostile: a board not held, prototype names and oversized styles keep nothing", async () => {
  await inTemporaryRoot(async (root) => {
    const appState = new MemoryAppState();
    await withCore(appState, root, async (core) => {
      const stranger = "01JB8Q00000000000000000NNE";
      const style = { fill: "pink" };
      assertEquals(
        await core.runCommand("app.board.style.remember", {
          board: stranger,
          kind: "sticky",
          style,
        }),
        { styles: {} },
      );
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      assertEquals(
        await core.runCommand("app.board.style.remember", {
          board: stranger,
          kind: "sticky",
          style,
        }),
        { styles: {} },
      );
      assertEquals(await appState.getSetting(lastStylesKey(stranger)), undefined);
      const plan = await newBoard(core, "Plan");
      // A prototype name is refused, or kept as plain data: never a way into Object.prototype.
      await expectPrototypeUntouched(async () => {
        for (const word of PROTOTYPE_WORDS) {
          await core.runCommand("app.board.style.remember", { board: plan, kind: word, style })
            .catch(() => null);
          await core.runCommand("app.board.style.remember", {
            board: plan,
            kind: "sticky",
            style: JSON.parse(`{"${word}": "red"}`),
          }).catch(() => null);
        }
      });
      await assertRejects(() =>
        core.runCommand("app.board.style.remember", { board: plan, kind: "constructor", style })
      );
      await core.runCommand("app.board.style.forget", { board: plan, kind: "prototype" });
      await core.runCommand("app.board.style.forget", { board: plan, kind: "sticky" });
      const many = Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`f${index}`, 1]));
      await assertRejects(() =>
        core.runCommand("app.board.style.remember", { board: plan, kind: "note", style: many })
      );
      await assertRejects(() =>
        core.runCommand("app.board.style.remember", {
          board: plan,
          kind: "note",
          style: { fill: "x".repeat(65) },
        })
      );
      assertEquals(await core.runCommand("app.board.style.read", { board: plan }), { styles: {} });
    });
  });
});

Deno.test("last styles: a kept value that is corrupt or oversized reads as none", () => {
  assertEquals(readLastStyles(undefined), {});
  assertEquals(readLastStyles("{not json"), {});
  assertEquals(readLastStyles("[]"), {});
  assertEquals(readLastStyles(JSON.stringify({ sticky: { fill: { deep: 1 } } })), {});
  assertEquals(readLastStyles(" ".repeat(MAX_LAST_STYLES_LENGTH + 1)), {});
  assertEquals(readLastStyles(JSON.stringify({ sticky: { fill: "pink" } })), {
    sticky: { fill: "pink" },
  });
});

Deno.test("last styles: an empty style forgets, and kinds past the most are refused", () => {
  const one = withLastStyle({}, "sticky", { fill: "pink" });
  assertEquals(withLastStyle(one, "sticky", {}), {});
  assertEquals(withoutLastStyle(one, "note"), one);
  let many = {};
  for (let index = 0; index < 30; index++) {
    many = withLastStyle(many, `kind${index}`, { fill: "red" });
  }
  assertEquals(Object.keys(many).length, 24);
  // A kind already kept can still change at the limit.
  assertEquals(withLastStyle(many, "kind0", { fill: "blue" })["kind0"], { fill: "blue" });
});
