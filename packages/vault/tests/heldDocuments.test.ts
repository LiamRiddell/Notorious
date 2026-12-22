/**
 * @module
 * The documents with held chunks (heldDocuments.ts, #3564): ids read from held paths, sorted and
 * distinct; paths of the tree, the thread index, other shapes and look-alikes name nothing; a
 * record at its most chunks stays within the answer's bound; the worker takes `vault.held` with
 * nothing but its id and refuses a message that carries more.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { handleVaultMessage, newId, type VaultReply, VaultWorkerState } from "../module.ts";
import { HeldChunks, MAX_HELD_CHUNKS } from "../src/heldChunks.ts";
import { heldDocumentsOf, MAX_HELD_DOCUMENTS } from "../src/heldDocuments.ts";

const REPLICA = newId();

const chunk = (document: string, number = 1) =>
  `docs/${document}/changes/${REPLICA}/${String(number).padStart(6, "0")}.chg`;

Deno.test("held documents: the documents of held chunks, distinct and sorted", () => {
  const [first, second] = [newId(), newId()].sort();
  assert(first !== undefined && second !== undefined);
  assertEquals(
    heldDocumentsOf([chunk(second, 2), chunk(first, 1), chunk(second, 1), chunk(first, 3)]),
    [first, second],
  );
  assertEquals(heldDocumentsOf([]), []);
});

Deno.test("held documents: the tree, the thread index and anything else name no document (hostile)", () => {
  const document = newId();
  const lower = document.toLowerCase();
  const odd = [
    `tree/changes/${REPLICA}/000001.chg`,
    `threads/changes/${REPLICA}/000001.chg`,
    "docs",
    "docs/",
    `docs//changes/${REPLICA}/000001.chg`,
    `docs/${lower}/changes/${REPLICA}/000001.chg`,
    `docs/${document}x/changes/${REPLICA}/000001.chg`,
    `docs/../changes/${REPLICA}/000001.chg`,
    `docs/<script>/changes/${REPLICA}/000001.chg`,
    ...PROTOTYPE_WORDS.map((word) => `docs/${word}/changes`),
    "",
  ];
  expectPrototypeUntouched(() => assertEquals(heldDocumentsOf(odd), []));
});

Deno.test("held documents: a record of the most chunks stays within the answer's bound (hostile)", () => {
  const paths = Array.from(
    { length: MAX_HELD_CHUNKS },
    (_, number) => chunk(newId(), number + 1),
  );
  assertEquals(heldDocumentsOf(paths).length, MAX_HELD_DOCUMENTS);
});

Deno.test("held documents: paths of other replicas are never held, so they name nothing", async () => {
  const held = new HeldChunks(REPLICA);
  const other = newId();
  await assertRejects(() => held.hold([`docs/${newId()}/changes/${other}/000001.chg`]));
  assertEquals(heldDocumentsOf(await held.paths()), []);
  const document = newId();
  await held.hold([chunk(document)]);
  assertEquals(heldDocumentsOf(await held.paths()), [document]);
});

/**
 * What the worker does with `data` right away: false when it is not the vault's, the refusal's
 * message when refused, or true when taken to run.
 */
function offer(data: unknown): boolean | string {
  const replies: VaultReply[] = [];
  const taken = handleVaultMessage(new VaultWorkerState(), data, [], (reply) => {
    replies.push(reply);
  });
  if (!taken) return false;
  const [reply] = replies;
  if (reply === undefined) return true;
  assert(reply.type === "error" && reply.code === "invalid_message", JSON.stringify(reply));
  return reply.message;
}

Deno.test("held documents: vault.held takes nothing but its id (hostile)", async () => {
  assertEquals(offer({ type: "vault.held", id: 1 }), true);
  assert(typeof offer({ type: "vault.held" }) === "string", "no id is refused");
  assert(typeof offer({ type: "vault.held", id: "1" }) === "string", "a text id is refused");
  assert(typeof offer({ type: "vault.held", id: 3, board: "x" }) === "string", "a field more");
  await new Promise((resolve) => setTimeout(resolve, 20));
});
