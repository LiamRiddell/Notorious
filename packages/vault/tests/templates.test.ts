/**
 * @module
 * The vault's templates in the vault worker (#228, ADR-0232): the fragment and the preview saved
 * as blobs and the template in the tree, read back after reopening and on start; a fragment that
 * does not read, a count that does not match it, or a preview that is no PNG refused before
 * anything is written; a fragment changed on disk refused when read; hostile messages refused
 * before the vault is touched; and a vault moved while open refusing the change by name.
 */
import { AS_TEST_DEVICE, TEST_DEVICE } from "./deviceKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
  renameWithRetry,
} from "#test-kit";
import { decodeBase64 } from "@std/encoding";
import { Board } from "@notorious/model";
import { fragmentOf, plainFragmentSource } from "@notorious/model/fragment";
import {
  handleVaultMessage,
  newId,
  VaultFenceError,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * A fragment holding one note, as the JSON text a copy makes.
 */
const FRAGMENT = (() => {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 50, text: "2 + 2" });
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["n1"], null);
  assert(made.ok);
  return JSON.stringify(made.fragment);
})();

/**
 * A picture one pixel square, as a PNG.
 */
const PIXEL = decodeBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
);

/**
 * A new vault in a temporary folder, removed after `run`.
 */
async function withVault(run: (folder: string, root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-templates-" }));
  try {
    const folder = join(root, "vault");
    await (await VaultService.start(
      folder,
      TEST_DEVICE.replica,
      true,
      null,
      null,
      null,
      TEST_DEVICE,
    ))
      .close();
    await run(folder, root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Sends one message to a worker state and answers its reply.
 */
async function sendTo(
  state: VaultWorkerState,
  message: Record<string, unknown>,
): Promise<VaultReply> {
  const replies: VaultReply[] = [];
  handleVaultMessage(state, message, [], (reply) => replies.push(reply));
  for (let tries = 0; tries < 400 && replies.length === 0; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return present(replies.shift());
}

/**
 * The value a message is answered with, failing on an error reply.
 */
async function answer(state: VaultWorkerState, message: Record<string, unknown>): Promise<unknown> {
  const reply = await sendTo(state, message);
  assert(reply.type === "vault.reply", JSON.stringify(reply));
  return reply.value;
}

/**
 * The files in a vault's blobs folder, by name.
 */
async function blobsIn(folder: string): Promise<string[]> {
  const names: string[] = [];
  try {
    for await (const entry of Deno.readDir(join(folder, "blobs"))) names.push(entry.name);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return names.sort();
}

Deno.test("templates: blobs written, the template in the tree, read back after reopening", async () => {
  await withVault(async (folder) => {
    const first = await VaultService.start(folder, newId(), false);
    assertEquals(first.templates(), []);
    const listed = await first.addTemplate("t1", "One note", "Sums", 1, FRAGMENT, PIXEL);
    const saved = present(listed[0]);
    assertEquals([saved.name, saved.description, saved.blocks], ["One note", "Sums", 1]);
    assert(saved.preview !== undefined && /^[0-9a-f]{64}\.png$/.test(saved.preview));
    // The fragment and the preview, each once, by their content.
    const blobs = await blobsIn(folder);
    assertEquals(blobs.length, 2);
    assert(blobs.includes(saved.preview));
    assertEquals(await first.readTemplate("t1"), FRAGMENT);
    // The same fragment again writes no new blob.
    await first.addTemplate("t2", "Again", "", 1, FRAGMENT, null);
    assertEquals((await blobsIn(folder)).length, 2);
    await first.renameTemplate("t2", "Again 2", "Described");
    await first.removeTemplate("t1");
    await first.close();
    // Another device opening the vault reads the same templates and fragment.
    const second = await VaultService.start(folder, newId(), false);
    assertEquals(second.templates().map((each) => [each.id, each.name, each.description]), [
      ["t2", "Again 2", "Described"],
    ]);
    assertEquals(await second.readTemplate("t2"), FRAGMENT);
    await assertRejects(() => second.readTemplate("t1"));
    await second.close();
  });
});

Deno.test("templates: a broken fragment, a wrong count or a preview that is no PNG writes nothing", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    const add = (fragment: string, blocks: number, preview: Uint8Array | null) =>
      assertRejects(() => vault.addTemplate("t", "T", "", blocks, fragment, preview));
    await add("not json", 1, null);
    await add("{}", 1, null);
    await add(JSON.stringify({ format: "notorious.fragment", version: 999 }), 1, null);
    await add(FRAGMENT, 2, null);
    await add(FRAGMENT, 1, new TextEncoder().encode("<svg onload=alert(1)>"));
    await add(FRAGMENT, 1, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]));
    await add(FRAGMENT, 1, new Uint8Array());
    // A fragment nested past JSON's limits, and a preview that is also a web page (#1685).
    await add("[".repeat(100_000) + "]".repeat(100_000), 1, null);
    await add(
      FRAGMENT,
      1,
      new Uint8Array([...PIXEL, ...new TextEncoder().encode("<html><script>")]),
    );
    assertEquals(vault.templates(), []);
    assertEquals(await blobsIn(folder), []);
    await vault.close();
  });
});

Deno.test("templates: a fragment changed on disk is refused when read", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    await vault.addTemplate("t", "T", "", 1, FRAGMENT, null);
    const [blob] = await blobsIn(folder);
    await Deno.writeTextFile(join(folder, "blobs", present(blob)), FRAGMENT.replace("2 + 2", "rm"));
    await assertRejects(() => vault.readTemplate("t"));
    await vault.close();
  });
});

Deno.test("templates: through the worker's messages, the start answer carries them", async () => {
  await withVault(async (folder) => {
    const state = new VaultWorkerState();
    const start = { type: "vault.start", id: 1, folder, ...AS_TEST_DEVICE, create: false };
    const started = await answer(state, { ...start, journal: null });
    assertEquals(Reflect.get(Object(started), "templates"), []);
    const add = {
      type: "vault.template.add",
      id: 2,
      template: "t",
      name: "T",
      description: "",
      blocks: 1,
      fragment: FRAGMENT,
      preview: null,
    };
    assertEquals(await answer(state, add), {
      templates: [{ id: "t", name: "T", description: "", blocks: 1 }],
    });
    assertEquals(await answer(state, { type: "vault.template.read", id: 3, template: "t" }), {
      fragment: FRAGMENT,
    });
    await answer(state, { type: "vault.template.rename", id: 4, template: "t", name: "U" });
    assertEquals(await answer(state, { type: "vault.template.remove", id: 5, template: "t" }), {
      templates: [],
    });
    // A refusal from the tree is answered as a failure, and changes nothing.
    const again = await sendTo(state, { type: "vault.template.remove", id: 6, template: "t" });
    assert(again.type === "error" && again.message.includes("no such template"));
    await state.service?.close();
  });
});

Deno.test("template messages: hostile fields are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const add = {
    type: "vault.template.add",
    template: "t",
    name: "T",
    description: "",
    blocks: 1,
    fragment: FRAGMENT,
    preview: null,
  };
  const cases: Record<string, unknown>[] = [
    { ...add, template: "../t" },
    { ...add, template: "a.b" },
    { ...add, template: "x".repeat(65) },
    { ...add, name: "" },
    { ...add, name: " T" },
    { ...add, name: "\u202ET" },
    { ...add, name: "x".repeat(121) },
    { ...add, description: "x".repeat(501) },
    { ...add, blocks: 0 },
    { ...add, blocks: 1.5 },
    { ...add, fragment: 7 },
    { ...add, preview: "not bytes" },
    { ...add, preview: new Uint8Array(30 * 1024 * 1024 + 1) },
    { ...add, extra: true },
    { type: "vault.template.rename", template: "t" },
    { type: "vault.template.remove", template: 7 },
    { type: "vault.template.read", template: "../t" },
  ];
  await expectPrototypeUntouched(async () => {
    for (const [index, message] of cases.entries()) {
      const reply = await sendTo(state, { ...message, id: index });
      assert(reply.type === "error", JSON.stringify(message).slice(0, 200));
      assertEquals(reply.code, "invalid_message", reply.message);
    }
    // A prototype word is an ordinary id and name: refused here only for want of a vault.
    for (const word of PROTOTYPE_WORDS.filter((one) => /^[A-Za-z0-9_-]+$/.test(one))) {
      const reply = await sendTo(state, { ...add, id: 99, template: word, name: word });
      assert(reply.type === "error" && reply.code === "handler_failed", word);
    }
  });
  assertEquals(state.service, null);
});

Deno.test("templates: a vault moved while open refuses the change by name, and writes nothing", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    await vault.addTemplate("t", "T", "", 1, FRAGMENT, null);
    const moved = `${folder} moved`;
    await renameWithRetry(folder, moved);
    try {
      const other = FRAGMENT.replace("2 + 2", "3 + 3");
      const error = await assertRejects(
        () => vault.addTemplate("u", "U", "", 1, other, null),
        VaultFenceError,
      );
      assertEquals(error.problem, "vault_moved");
      await assertRejects(() => vault.renameTemplate("t", "T2"), VaultFenceError);
      await assertRejects(() => vault.removeTemplate("t"), VaultFenceError);
      assertEquals(vault.templates().map((each) => each.name), ["T"]);
      assertEquals((await blobsIn(moved)).length, 1);
    } finally {
      await renameWithRetry(moved, folder);
    }
    // Back in place, a change goes through again.
    assertEquals((await vault.addTemplate("u", "U", "", 1, FRAGMENT, null)).length, 2);
    await vault.close();
  });
});
