/**
 * A paste of pointed blocks makes new content (#1674): the core makes a new document for each
 * distinct asset a fragment points at, from its source in the same vault or another open one,
 * hands the paste the new assets and vouches for them in the run. Refused by name, with nothing
 * pasted: a copy from no board or from a vault that is not open (`not_allowed`); an asset that is
 * not a live document here (`missing`); a plugin that is off (`not_allowed`); more contents than
 * a run may vouch for, or one past the copy's limit, with the counts (`too_large`). Every source
 * is checked before any document is made. Hostile fragments are the board's to refuse by name.
 */
import { assert, assertEquals } from "@std/assert";
import { joinContentType } from "@notorious/model";
import { FRAGMENT_FORMAT, FRAGMENT_VERSION } from "@notorious/model/fragment";
import type { CommandCall } from "@notorious/protocol";
import type { AssetView } from "@notorious/protocol/assets";
import { FIXTURE_ROWS } from "#content-fixtures";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ProtocolError } from "@notorious/protocol";
import { LimitExceededError, NotFoundError } from "@notorious/validation/errors";
import { type PasteContentParts, resolvePastedContent } from "../src/contentPaste.ts";

joinContentType("tables", FIXTURE_ROWS);

const HERE = "01JB8Q00000000000000000CC1";
const ORIGIN = "01JB8Q00000000000000000CC2";
const ELSEWHERE = "01JB8Q00000000000000000CC3";
const SOURCE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1A";
const SECOND = "01JB8Q6Z3V4K5M6N7P8Q9R0S1B";

/**
 * A fragment copied on `origin` whose tables point at `assets`, one block each.
 */
function fragmentOf(origin: string | null, assets: readonly string[]): unknown {
  return {
    format: FRAGMENT_FORMAT,
    vault: 3,
    version: FRAGMENT_VERSION,
    origin: { board: origin, bounds: { x: 0, y: 0, w: 400, h: 200 } },
    blocks: assets.map((asset, at) => ({
      id: `t${at}`,
      kind: "table",
      x: at * 500,
      y: 0,
      w: 400,
      h: 200,
      title: `Table ${at}`,
      text: "",
      parent: null,
      collapsed: false,
      style: {},
      content: { asset },
    })),
    connectors: [],
  };
}

/**
 * A paste call.
 */
function paste(fragment: unknown): CommandCall {
  return { command: "board.blocks.paste", input: { fragment, at: { x: 0, y: 0 } } };
}

/**
 * An asset as the vault answers it.
 */
function view(id: string, extra: Partial<AssetView> = {}): AssetView {
  return {
    id,
    kind: "document",
    type: FIXTURE_ROWS.type,
    group: "document",
    bytes: 10,
    name: "Costs",
    addedBy: "person",
    added: 1,
    project: null,
    trashed: false,
    ...extra,
  };
}

/**
 * What the fakes were asked.
 */
interface Asked {
  readonly copies: string[];
  readonly origins: string[];
  readonly names: string[];
}

/**
 * Parts over fakes: the boards `HERE` and `ORIGIN` are in vault `V1`, `ELSEWHERE` in `V2`; the
 * assets in `held` are documents, a copy of one answers `copy-of-<asset>` padded to an id.
 */
function fakes(
  options: {
    held?: Readonly<Record<string, Partial<AssetView>>>;
    enabled?: boolean;
    failOn?: Readonly<Record<string, unknown>>;
  } = {},
): { parts: PasteContentParts; asked: Asked } {
  const asked: Asked = { copies: [], origins: [], names: [] };
  const held = options.held ?? { [SOURCE]: {}, [SECOND]: {} };
  const parts: PasteContentParts = {
    vaultOf: (board) =>
      board === ELSEWHERE ? "V2" : board === HERE || board === ORIGIN ? "V1" : null,
    read: (_board, asset) => {
      const found = held[asset];
      return Promise.resolve(found === undefined ? null : view(asset, found));
    },
    copy: (origin, _board, asset, name) => {
      asked.copies.push(asset);
      asked.origins.push(origin);
      asked.names.push(name);
      const failure = options.failOn?.[asset];
      if (failure !== undefined) return Promise.reject(failure);
      return Promise.resolve({ asset: `${asset.slice(0, 25)}Z`, type: FIXTURE_ROWS.type });
    },
    enabled: () => options.enabled ?? true,
  };
  return { parts, asked };
}

Deno.test("paste content: a run with no paste of pointed blocks passes untouched", async () => {
  const { parts, asked } = fakes();
  const commands = [
    { command: "board.block.add", input: { block: { id: "x" } } },
    paste(fragmentOf(ORIGIN, [])),
    paste("not a fragment"),
    paste(null),
    { command: "board.blocks.paste", input: null },
  ];
  const result = await resolvePastedContent(parts, HERE, commands, []);
  assert(result.ok);
  assertEquals(result.commands, commands);
  assertEquals(asked.copies, []);
});

Deno.test("paste content: each distinct asset is copied once and the paste is pointed at the copies, vouched for", async () => {
  const { parts, asked } = fakes();
  const pasted = fragmentOf(ORIGIN, [SOURCE, SECOND, SOURCE]);
  const result = await resolvePastedContent(parts, HERE, [paste(pasted)], [
    { asset: "01JB8Q6Z3V4K5M6N7P8Q9R0S1Q", type: "dataset" },
  ]);
  assert(result.ok);
  assertEquals(asked.copies, [SOURCE, SECOND]);
  assertEquals(asked.names, ["Table 0", "Table 1"]);
  const input = Object(result.commands[0]?.input);
  assertEquals(input.pointers, [
    { block: "t0", asset: `${SOURCE.slice(0, 25)}Z` },
    { block: "t1", asset: `${SECOND.slice(0, 25)}Z` },
    { block: "t2", asset: `${SOURCE.slice(0, 25)}Z` },
  ]);
  // The fragment itself is left as it came, and the run's earlier grants stay.
  assertEquals(input.fragment, pasted);
  assertEquals(result.grants.map((grant) => grant.asset), [
    "01JB8Q6Z3V4K5M6N7P8Q9R0S1Q",
    `${SOURCE.slice(0, 25)}Z`,
    `${SECOND.slice(0, 25)}Z`,
  ]);
});

Deno.test("paste content: a copy from another open vault is copied from its own board, and the same id in two vaults is two copies", async () => {
  const { parts, asked } = fakes();
  const result = await resolvePastedContent(parts, HERE, [
    paste(fragmentOf(ELSEWHERE, [SOURCE])),
    paste(fragmentOf(ORIGIN, [SOURCE])),
  ], []);
  assert(result.ok);
  assertEquals(asked.origins, [ELSEWHERE, ORIGIN]);
  assertEquals(asked.copies, [SOURCE, SOURCE]);
  assertEquals(result.grants.length, 2);
});

Deno.test("paste content: a copy from no board or from a vault not open is refused before any copy", async () => {
  for (const origin of [null, "01JB8Q00000000000000000CC9"]) {
    const { parts, asked } = fakes();
    const result = await resolvePastedContent(
      parts,
      HERE,
      [paste(fragmentOf(origin, [SOURCE]))],
      [],
    );
    assertEquals(result.ok, false);
    assertEquals(result.ok ? "" : result.code, "not_allowed");
    assertEquals(asked.copies, []);
  }
  // A destination board no open vault holds.
  const { parts, asked } = fakes();
  const result = await resolvePastedContent(parts, "01JB8Q00000000000000000CC9", [
    paste(fragmentOf(ORIGIN, [SOURCE])),
  ], []);
  assertEquals(result.ok ? "" : result.code, "not_allowed");
  assertEquals(asked.copies, []);
});

Deno.test("paste content: an asset that is no live document here, or a plugin that is off, refuses the paste before any copy", async () => {
  const cases: [string, ReturnType<typeof fakes>, string][] = [
    ["gone", fakes({ held: { [SECOND]: {} } }), "missing"],
    ["a file", fakes({ held: { [SOURCE]: { kind: "file" }, [SECOND]: {} } }), "missing"],
    ["trashed", fakes({ held: { [SOURCE]: { trashed: true }, [SECOND]: {} } }), "missing"],
    ["off", fakes({ enabled: false }), "not_allowed"],
    ["unknown type", fakes({ held: { [SOURCE]: { type: "ghost" }, [SECOND]: {} } }), "not_allowed"],
  ];
  for (const [name, { parts, asked }, code] of cases) {
    // The second asset is fine: the refusal comes before it is copied.
    const result = await resolvePastedContent(parts, HERE, [
      paste(fragmentOf(ORIGIN, [SECOND, SOURCE])),
    ], []);
    assertEquals(result.ok ? "" : result.code, code, name);
    assertEquals(asked.copies, [], name);
  }
});

Deno.test("paste content: more contents than a run may vouch for are refused with the counts", async () => {
  const assets = Array.from(
    { length: 65 },
    (_, at) => `01JB8Q6Z3V4K5M6N7P8Q9R0${String(at).padStart(3, "0")}`,
  );
  const { parts, asked } = fakes({ held: Object.fromEntries(assets.map((asset) => [asset, {}])) });
  const result = await resolvePastedContent(parts, HERE, [paste(fragmentOf(ORIGIN, assets))], []);
  assertEquals(result.ok, false);
  assert(!result.ok && result.code === "too_large");
  assert(result.message.includes("at most 64") && result.message.includes("65"), result.message);
  assertEquals(asked.copies, []);
});

Deno.test("paste content: a source past the copy's limit is refused with its counts, and one the vault lost as missing", async () => {
  const limit = new LimitExceededError({
    message: "too many",
    context: { entries: 700_000, limit: 600_000 },
  });
  // The refusal crosses the worker wrapped, its typed error as the cause.
  const wrapped = new ProtocolError("handler_failed", "too many", { cause: limit });
  const { parts } = fakes({ failOn: { [SOURCE]: wrapped } });
  const big = await resolvePastedContent(parts, HERE, [paste(fragmentOf(ORIGIN, [SOURCE]))], []);
  assert(!big.ok && big.code === "too_large");
  assert(big.message.includes("700000") && big.message.includes("600000"), big.message);
  assert(big.message.includes("entries"), big.message);
  // A value too long to carry across vaults is counted in characters.
  const long = new ProtocolError("handler_failed", "long", {
    cause: new LimitExceededError({
      message: "long",
      context: { entries: 9_000_000, limit: 8_388_608, unit: "characters" },
    }),
  });
  const text = await resolvePastedContent(
    fakes({ failOn: { [SOURCE]: long } }).parts,
    HERE,
    [paste(fragmentOf(ELSEWHERE, [SOURCE]))],
    [],
  );
  assert(!text.ok && text.code === "too_large");
  assert(text.message.includes("9000000 characters"), text.message);
  const lost = new ProtocolError("handler_failed", "gone", {
    cause: new NotFoundError({ message: "gone" }),
  });
  const missing = await resolvePastedContent(fakes({ failOn: { [SOURCE]: lost } }).parts, HERE, [
    paste(fragmentOf(ORIGIN, [SOURCE])),
  ], []);
  assert(!missing.ok && missing.code === "missing");
});

Deno.test("paste content: a copy that fails midway refuses the paste, and a failure nothing expected goes on", async () => {
  const { parts, asked } = fakes({ failOn: { [SECOND]: new NotFoundError({ message: "gone" }) } });
  const result = await resolvePastedContent(parts, HERE, [
    paste(fragmentOf(ORIGIN, [SOURCE, SECOND])),
  ], []);
  assert(!result.ok);
  // The first copy was made and is left for a person to find; nothing points at it.
  assertEquals(asked.copies, [SOURCE, SECOND]);
  const unexpected = fakes({ failOn: { [SOURCE]: new TypeError("a bug") } });
  let thrown: unknown = null;
  try {
    await resolvePastedContent(unexpected.parts, HERE, [paste(fragmentOf(ORIGIN, [SOURCE]))], []);
  } catch (error) {
    thrown = error;
  }
  assert(thrown instanceof TypeError);
});

Deno.test("paste content: hostile fragments are left for the board to refuse by name", async () => {
  const { parts, asked } = fakes();
  const hostile: unknown[] = [
    { ...Object(fragmentOf(ORIGIN, [SOURCE])), version: FRAGMENT_VERSION + 1 },
    { ...Object(fragmentOf(ORIGIN, [SOURCE])), vault: 2 },
    JSON.parse(`{"__proto__": {"blocks": []}, "format": "x"}`),
    ...PROTOTYPE_WORDS,
    fragmentOf(ORIGIN, ["../../escape"]),
    fragmentOf(ORIGIN, [SOURCE.toLowerCase()]),
  ];
  for (const fragment of hostile) {
    const result = await resolvePastedContent(parts, HERE, [paste(fragment)], []);
    assert(result.ok);
    assertEquals(result.commands, [paste(fragment)]);
  }
  assertEquals(asked.copies, []);
});
