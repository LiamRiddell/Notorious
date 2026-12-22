/**
 * @module
 * What the core vouches for in a person's run (ADR-0486, #1985): the pictures and files the run
 * names that the registry holds and has not trashed, each with the type the registry sniffed; a
 * trashed asset, one the registry does not hold, a legacy blob name and a registry that fails give
 * no grant, so the server's one refusal answers them; the grants the run already carried stay, and
 * a run never carries more than the most the server reads.
 */
import { assertEquals } from "@std/assert";
import type { CommandCall } from "@notorious/protocol";
import { MAX_POINTER_GRANTS, type PointerGrant } from "@notorious/protocol/contentPointer";
import { personGrants } from "../src/personGrants.ts";

const HELD = "01JB8Q6Z3V4K5M6N7P8Q9R0S1D";
const TRASHED = "01JB8Q6Z3V4K5M6N7P8Q9R0S1E";
const NOWHERE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1F";
const BROKEN = "01JB8Q6Z3V4K5M6N7P8Q9R0S1G";

/**
 * An asset as the registry answers it.
 */
function view(id: string, type: string, trashed: boolean) {
  return {
    id,
    kind: "file",
    type,
    group: "image",
    bytes: 10,
    name: "Picture.png",
    addedBy: "person",
    added: 1,
    project: null,
    trashed,
  };
}

/**
 * A registry that holds `HELD` (a picture), `TRASHED` and fails for `BROKEN`, counting its asks.
 */
function registry() {
  const asked: string[] = [];
  return {
    asked,
    assetRequest: (message: Readonly<Record<string, unknown>>) => {
      const id = String(message["asset"]);
      asked.push(id);
      if (id === BROKEN) return Promise.reject(new Error("the worker stopped"));
      if (id === HELD) return Promise.resolve(view(HELD, "image/png", false));
      if (id === TRASHED) return Promise.resolve(view(TRASHED, "image/png", true));
      return Promise.resolve(null);
    },
  };
}

/**
 * A call that adds an image of each of `names`.
 */
function adds(...names: string[]): CommandCall[] {
  return names.map((name, at) => ({
    command: "board.image.add",
    input: { id: `i${at}`, image: { asset: name, width: 4, height: 3 } },
  }));
}

Deno.test("person grants: a held picture is vouched for with its type; trashed, unknown and failing ones are not", async () => {
  const thread = registry();
  const names = [HELD, TRASHED, NOWHERE, BROKEN].map((id) => `${id}.png`);
  const grants = await personGrants(thread, adds(...names), []);
  assertEquals(grants, [{ asset: HELD, type: "image/png" }]);
  assertEquals(thread.asked, [HELD, TRASHED, NOWHERE, BROKEN]);
});

Deno.test("person grants: a legacy blob name, a content pointer and a run that names nothing ask nothing", async () => {
  const thread = registry();
  const legacy = `${"ab".repeat(32)}.png`;
  const point = [{ command: "board.block.point", input: { id: "t", asset: HELD } }];
  const mixed = [...adds(legacy), ...point, { command: "board.block.move", input: { id: "a" } }];
  assertEquals(await personGrants(thread, mixed, []), []);
  assertEquals(thread.asked, []);
});

Deno.test("person grants: what the run already carried stays, once, and a board in no vault changes nothing", async () => {
  const thread = registry();
  const carried: PointerGrant = { asset: HELD, type: "dataset" };
  assertEquals(await personGrants(thread, adds(`${HELD}.png`), [carried]), [carried]);
  assertEquals(thread.asked, []);
  assertEquals(await personGrants(null, adds(`${HELD}.png`), [carried]), [carried]);
});

Deno.test("person grants: a run that names more assets than may be vouched for gets the first of them", async () => {
  const held = (at: number) => `01JB8Q6Z3V4K5M6N7P8Q9R${String(at).padStart(4, "0")}`;
  const thread = {
    assetRequest: (message: Readonly<Record<string, unknown>>) =>
      Promise.resolve(view(String(message["asset"]), "image/png", false)),
  };
  const names = Array.from({ length: 200 }, (_, at) => `${held(at)}.png`);
  const grants = await personGrants(thread, adds(...names), []);
  assertEquals(grants.length, MAX_POINTER_GRANTS);
});
