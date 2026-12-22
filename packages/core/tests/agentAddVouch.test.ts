/**
 * What the core vouches for in the run it makes for an agent's `vault.content.add` (#1677, ADR-0435):
 * the new document, and an asset the block names that a block on another board of the agent's
 * scope shows now, and nothing else. An asset of a board outside the scope, one that is nowhere,
 * trashed, or named by a look-alike id gets no grant, whatever else the run names, so the
 * collaboration server refuses the pointer in the one set of words every unvouched pointer gets.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { CommandCall } from "@notorious/protocol";
import type { PointerGrant } from "@notorious/protocol/contentPointer";
import { MAX_REACHED_ASSETS, type ReachPlace, reachSources } from "../src/agentReach.ts";
import { reachVouch } from "../src/agentAddVouch.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const IN_SCOPE = "01JB8Q00000000000000000BRE";
const OUTSIDE = "01JB8Q00000000000000000BRF";
const SHOWN = "01JB8Q6Z3V4K5M6N7P8Q9R0S1A";
const HIDDEN = "01JB8Q6Z3V4K5M6N7P8Q9R0S1B";
const TRASHED = "01JB8Q6Z3V4K5M6N7P8Q9R0S1C";
const NOWHERE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1D";
const NEW_DOCUMENT = "01JB8Q6Z3V4K5M6N7P8Q9R0S1E";

/**
 * The sources of a scope that names the boards `scope`: the table says where each asset is shown,
 * each board's index agrees, the registry holds the assets of the table (the trashed one is
 * refused), and nothing was stored lately. `asked` collects each asset the table is asked about.
 */
function sourcesOf(scope: readonly string[]) {
  const table: Record<string, readonly ReachPlace[]> = {
    [SHOWN]: [{ board: IN_SCOPE, block: "b1" }],
    [HIDDEN]: [{ board: OUTSIDE, block: "b2" }],
    [TRASHED]: [{ board: IN_SCOPE, block: "b3" }],
  };
  const asked: string[] = [];
  const sources = reachSources({
    board: BOARD,
    scope: () => scope,
    boards: () => [BOARD, IN_SCOPE, OUTSIDE],
    placesOf: (asset, boards) => {
      asked.push(asset);
      return Promise.resolve((table[asset] ?? []).filter((place) => boards.has(place.board)));
    },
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
  // Every place the table names is still pointing at its asset in the board index.
  return { sources: { ...sources, pointsAt: () => Promise.resolve(true) }, asked };
}

/**
 * An add of a block whose table row names the files `assets`, pointed at the new document.
 */
function add(...assets: string[]): CommandCall[] {
  const rows = [{ id: "r1", files: assets.map((asset) => ({ asset })) }];
  const block = { id: "t9", kind: "table", table: { columns: [], rows } };
  return [
    { command: "board.block.add", input: { block } },
    { command: "board.block.point", input: { id: "t9", asset: NEW_DOCUMENT } },
  ];
}

const OWN: PointerGrant = { asset: NEW_DOCUMENT, type: "dataset" };
const assetsOf = (grants: readonly PointerGrant[]) => grants.map((grant) => grant.asset);

Deno.test("agent add vouch: an asset a board of the scope shows is vouched for with its type, beside the new document", async () => {
  const { sources } = sourcesOf([BOARD, IN_SCOPE]);
  const grants = await reachVouch(sources)(null, add(`${SHOWN}.png`), [OWN]);
  assertEquals(grants, [OWN, { asset: SHOWN, type: "file" }]);
});

Deno.test("agent add vouch: an asset of a board outside the scope, nowhere, or trashed gets no grant, however many are named", async () => {
  const { sources } = sourcesOf([BOARD, IN_SCOPE]);
  const grants = await reachVouch(sources)(
    null,
    add(`${HIDDEN}.png`, `${NOWHERE}.png`, `${TRASHED}.png`, `${SHOWN}.png`),
    [OWN],
  );
  // Only the one a board of the scope shows is vouched; the server refuses the rest.
  assertEquals(assetsOf(grants), [NEW_DOCUMENT, SHOWN]);
});

Deno.test("agent add vouch: a scope without the board an asset is shown on gets none, and a wider scope does", async () => {
  const narrow = sourcesOf([BOARD]);
  const none = await reachVouch(narrow.sources)(null, add(`${SHOWN}.png`), [OWN]);
  assertEquals(assetsOf(none), [NEW_DOCUMENT]);
  const wide = sourcesOf([BOARD, IN_SCOPE, OUTSIDE]);
  const some = await reachVouch(wide.sources)(null, add(`${HIDDEN}.png`), [OWN]);
  assertEquals(assetsOf(some), [NEW_DOCUMENT, HIDDEN]);
});

Deno.test("agent add vouch: look-alike and hostile names name no asset, and none is looked up", async () => {
  const { sources, asked } = sourcesOf([BOARD, IN_SCOPE]);
  const names = [
    `${SHOWN.toLowerCase()}.png`,
    `${SHOWN} .png`,
    ` ${SHOWN}.png`,
    `../${SHOWN}.png`,
    `${SHOWN}.png/../${SHOWN}.png`,
    `${SHOWN.slice(0, 25)}.png`,
    `${SHOWN}0.png`,
    ...PROTOTYPE_WORDS,
    ...PROTOTYPE_WORDS.map((word) => `${word}.png`),
  ];
  for (const name of names) {
    assertEquals(await reachVouch(sources)(null, add(name), [OWN]), [OWN], name);
  }
  // Only the new document's own pointer was ever named to the table.
  assertEquals(asked.every((asset) => asset === NEW_DOCUMENT), true);
  // A name with the right id and another extension is the same asset, whose pointer the server
  // checks by its own pattern: it is vouched for only when its board is in the scope.
  for (const extension of [".PNG", ".exe", ".bin", ""]) {
    const inScope = await reachVouch(sources)(null, add(`${SHOWN}${extension}`), [OWN]);
    assertEquals(assetsOf(inScope), [NEW_DOCUMENT, SHOWN], extension);
    const outside = await reachVouch(sources)(null, add(`${HIDDEN}${extension}`), [OWN]);
    assertEquals(assetsOf(outside), [NEW_DOCUMENT], extension);
  }
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("agent add vouch: a run past the most assets is looked up for the first ones only, and one naming none asks nothing", async () => {
  const many = sourcesOf([BOARD, IN_SCOPE]);
  const ids = Array.from(
    { length: MAX_REACHED_ASSETS + 5 },
    (_, at) => `01JB8Q6Z3V4K5M6N7P8Q9R0S${(at + 10).toString(36).toUpperCase().padStart(2, "0")}`,
  );
  await reachVouch(many.sources)(null, add(...ids.map((id) => `${id}.png`)), [OWN]);
  assertEquals(many.asked.length <= MAX_REACHED_ASSETS, true);
  const quiet = sourcesOf([BOARD, IN_SCOPE]);
  const named = [{ command: "board.block.add", input: {} }];
  assertEquals(await reachVouch(quiet.sources)(null, named, [OWN]), [OWN]);
  assertEquals(quiet.asked, []);
});
