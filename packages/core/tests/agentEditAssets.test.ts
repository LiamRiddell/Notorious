/**
 * The assets an agent's content edits name (#2712 follow-up, ADR-0486): a dataset keeps a row's files
 * in its content document, and `vault.content.add` takes the document's first edits from the agent,
 * where only the content type's schema reads them (the shape of an id). Every asset the edits name,
 * at any depth and in any operation, is held to the agent's reach, and an edit list that names one
 * the scope does not reach, one that is nowhere or trashed, or more than an honest add names, is
 * refused whole.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type ReachPlace, reachSources } from "../src/agentReach.ts";
import { assetsInEdits, editsReached, MAX_NAMED } from "../src/agentEditAssets.ts";

const IN_SCOPE = "01JB8Q00000000000000000BRE";
const OUTSIDE = "01JB8Q00000000000000000BRF";
const SHOWN = "01JB8Q6Z3V4K5M6N7P8Q9R0S1A";
const HIDDEN = "01JB8Q6Z3V4K5M6N7P8Q9R0S1B";
const TRASHED = "01JB8Q6Z3V4K5M6N7P8Q9R0S1C";
const NOWHERE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1D";

/**
 * Sources of a scope naming the boards `scope`: the table says where each asset is shown, each
 * board's index agrees, and the registry holds them (the trashed one is refused).
 */
function sourcesOf(scope: readonly string[]) {
  // Where each asset is shown now: SHOWN and TRASHED in the scope's board, HIDDEN outside it.
  const table: Record<string, readonly ReachPlace[]> = {
    [SHOWN]: [{ board: IN_SCOPE, block: "b1" }],
    [HIDDEN]: [{ board: OUTSIDE, block: "b2" }],
    [TRASHED]: [{ board: IN_SCOPE, block: "b3" }],
  };
  // The edits of an add count every board of the scope, the board it adds on among them, so none is
  // left out of the table by name.
  const sources = reachSources({
    board: "",
    scope: () => scope,
    boards: () => [IN_SCOPE, OUTSIDE],
    placesOf: (asset, boards) =>
      Promise.resolve((table[asset] ?? []).filter((place) => boards.has(place.board))),
    asset: (asset) =>
      Promise.resolve(
        asset === TRASHED
          ? { type: "file", trashed: true }
          : asset in table
          ? { type: "file", trashed: false }
          : null,
      ),
    stored: () => false,
    host: {
      use: () => () => {},
      open: () => Promise.resolve(),
      connect: () => {
        throw new Error("the index is read through pointsAt in this test");
      },
      person: () => "person",
      own: () => {},
    },
  });
  return { ...sources, pointsAt: () => Promise.resolve(true) };
}

/**
 * An edit that sets a row's file, as the dataset keeps it.
 */
const file = (asset: string) => ({
  operation: "set",
  root: "files",
  key: `r1.${asset}`,
  value: { asset },
});

Deno.test("edit assets: a file set in any root, at any depth, names its asset, each once, in order", () => {
  const edits = [
    { operation: "set", root: "columns", key: "c1", value: "Name" },
    file(SHOWN),
    file(SHOWN),
    { operation: "set", root: "notes", key: "a", value: { deep: [{ more: { asset: HIDDEN } }] } },
    { operation: "text", root: "t", changes: [{ insert: "an asset 01JB8Q6Z3V4K5M6N7P8Q9R0S1D" }] },
    { operation: "move", root: "files", key: `r1.${NOWHERE}`, index: 0 },
  ];
  assertEquals(assetsInEdits(edits), [SHOWN, HIDDEN]);
  assertEquals(assetsInEdits([]), []);
  assertEquals(assetsInEdits([{ operation: "set", root: "columns", key: "c1", value: "x" }]), []);
});

Deno.test("edit assets: look-alike, hostile and bare words name no asset, and the walk is bounded", () => {
  const names = [
    SHOWN.toLowerCase(),
    ` ${SHOWN}`,
    `../${SHOWN}`,
    SHOWN.slice(0, 25),
    `${SHOWN}0`,
    "",
    7,
    null,
    ...PROTOTYPE_WORDS,
  ];
  for (const name of names) {
    assertEquals(
      assetsInEdits([{ operation: "set", root: "files", key: "k", value: { asset: name } }]),
      [],
      String(name),
    );
  }
  // A value deeper than the walk goes names none; one that names too many is no honest add.
  let deep: unknown = { asset: SHOWN };
  for (let level = 0; level < 20; level++) deep = { next: deep };
  assertEquals(assetsInEdits([{ operation: "set", root: "r", key: "k", value: deep }]), []);
  const many = Array.from(
    { length: MAX_NAMED + 1 },
    (_, at) => file(`01JB8Q6Z3V4K5M6N7P8Q9${10_000 + at}`),
  );
  assertEquals(assetsInEdits(many), null);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("edit assets: an asset a board of the scope shows is reached, and every other is not", async () => {
  const sources = sourcesOf([IN_SCOPE]);
  assert(await editsReached([file(SHOWN)], sources));
  assert(await editsReached([], sources), "edits that name none are reached");
  // One that is out of reach spoils the whole list, wherever it sits and whatever else it names.
  for (const asset of [HIDDEN, NOWHERE, TRASHED]) {
    assertEquals(await editsReached([file(SHOWN), file(asset)], sources), false, asset);
    assertEquals(await editsReached([file(asset), file(SHOWN)], sources), false, asset);
  }
  // A scope that names the other board reaches what it shows.
  assert(await editsReached([file(HIDDEN)], sourcesOf([IN_SCOPE, OUTSIDE])));
});

Deno.test("edit assets: more than eight assets are looked up in batches, and one out of reach in the last still refuses", async () => {
  const sources = sourcesOf([IN_SCOPE]);
  const ids = Array.from(
    { length: 20 },
    (_, at) => `01JB8Q6Z3V4K5M6N7P8Q9${20_000 + at}`,
  );
  // None of these is anywhere, so the first batch already refuses; the shown one alone passes.
  assertEquals(await editsReached(ids.map(file), sources), false);
  assert(await editsReached([file(SHOWN)], sources));
});
