/**
 * A block made with its own content document (#1668): the vault makes the document first, then
 * the block is added and pointed at it in one run that carries the core's grant for exactly that
 * asset; a type no enabled plugin owns, a vault that is not open and a vault that refuses the
 * document are each answered by name with no run sent, so the board is left as it was. With first
 * content, the edits are written and saved before the run, which carries their group; a run the
 * board refuses takes the edits back, and content that is refused, unsaved or will not open sends
 * no run.
 */
import { assert, assertEquals } from "@std/assert";
import { ContentEditError, joinContentType } from "@notorious/model";
import { FIXTURE_ROWS } from "#content-fixtures";
import { ArgumentError } from "@notorious/validation/errors";
import { ContentUnavailable } from "../src/contentPool.ts";
import { addWithContent, type ContentCreation } from "../src/contentCreation.ts";

joinContentType("tables", FIXTURE_ROWS);

const BOARD = "01JB8Q00000000000000000CC1";
const ASSET = "01JB8Q6Z3V4K5M6N7P8Q9R0S1A";
const BLOCK = { id: "t1", kind: "table", x: 0, y: 0, w: 400, h: 200 };
const MAKER = { name: "t1", addedBy: "person", project: null };

/**
 * A creation over fakes that records what it was asked, in order.
 */
function fakes(options: FakeOptions = {}) {
  const asked: string[] = [];
  const runs: unknown[][] = [];
  const remembered: string[] = [];
  const creation: ContentCreation = {
    enabled: () => options.enabled ?? true,
    thread: options.open === false ? null : {
      createContent: (type, version) => {
        asked.push(`create ${type} ${version}`);
        if (options.refuse === true) {
          return Promise.reject(
            new ArgumentError({ code: "vault.content-refused", message: "refused" }),
          );
        }
        return Promise.resolve(ASSET);
      },
    },
    run: (...call) => {
      asked.push("run");
      runs.push(call);
      return Promise.resolve(
        options.board === "refuses"
          ? { ok: false, code: "locked", message: "locked", history: { undo: 2, redo: 0 } }
          : { ok: true, seq: 1, history: { undo: 1, redo: 0, undoLabel: "Add a block" } },
      );
    },
    // The first content's parts: each edit, undo, save and open is recorded in the order asked.
    content: {
      pool: {
        edit: (token, document, planner, _edits, link) => {
          asked.push(`edit ${token} ${document} ${planner} ${link === null ? "" : "linked"}`);
          return Promise.resolve(
            options.content === "refused" || options.content === "floor"
              ? { ok: false, error: refusalOf(options.content) }
              : { ok: true, edits: 1, frontiers: ["1@7"] },
          );
        },
        undoGroup: (token, document) => {
          asked.push(`undo ${token} ${document}`);
          return Promise.resolve({ ok: true, edits: 1 });
        },
        save: () => {
          asked.push("save");
          return Promise.resolve(options.content !== "unsaved");
        },
      },
      tokenFor: (board, document, type) => {
        asked.push(`open ${board === BOARD} ${document} ${type}`);
        if (options.content === "unopened") {
          return Promise.reject(new ContentUnavailable(document));
        }
        return Promise.resolve("token");
      },
      // A remembered group is recorded by its length and the documents it wrote.
      remember: (group, halves) => {
        remembered.push(`${group.length} ${halves.map((half) => half.document).join(",")}`);
      },
    },
  };
  return { creation, asked, runs, remembered };
}

/**
 * How the fakes answer: a plugin off, no vault open, a vault that refuses the document, a
 * content half refused, unsaved or whose document will not open, and a board that refuses.
 */
interface FakeOptions {
  readonly enabled?: boolean;
  readonly open?: boolean;
  readonly refuse?: boolean;
  readonly content?: "refused" | "floor" | "unsaved" | "unopened";
  readonly board?: "refuses";
}

/**
 * The content actor's refusal of an edit, or of every edit from a device below the floor.
 */
function refusalOf(content: "refused" | "floor"): ContentEditError {
  return content === "floor"
    ? new ContentEditError("update_required", "update Notorious first")
    : new ContentEditError("bad_edit", "a set is of no form");
}

const FIRST = [{ operation: "set", root: "columns", key: "c1", value: "Name" }];

Deno.test("content creation: the document is made first, then added and pointed in one run with its grant", async () => {
  const { creation, asked, runs } = fakes();
  const result = await addWithContent(creation, BOARD, BLOCK, FIXTURE_ROWS.type, "Add a table");
  assertEquals(result.ok, true);
  assertEquals(asked, [`create ${FIXTURE_ROWS.type} 1`, "run"]);
  const [board, commands, note, group, imported, grants, link] = runs[0] ?? [];
  assertEquals([board, note, group, imported, link], [BOARD, "Add a table", null, false, null]);
  assertEquals(commands, [
    { command: "board.block.add", input: { block: BLOCK } },
    { command: "board.block.point", input: { id: "t1", asset: ASSET } },
  ]);
  assertEquals(grants, [{ asset: ASSET, type: FIXTURE_ROWS.type }]);
});

Deno.test("content creation: a plugin off, a vault not open or a refused document sends no run", async () => {
  const cases: readonly [Parameters<typeof fakes>[0], string][] = [
    [{ enabled: false }, "not_allowed"],
    [{ open: false }, "no_board"],
    [{ refuse: true }, "invalid"],
  ];
  for (const [options, code] of cases) {
    const { creation, runs } = fakes(options);
    const result = await addWithContent(creation, BOARD, BLOCK, FIXTURE_ROWS.type, null);
    assertEquals(result.ok ? "ok" : result.code, code, JSON.stringify(options));
    assertEquals(runs.length, 0);
  }
  const { creation, runs } = fakes();
  for (const type of ["noSuchType", "__proto__", "<script>"]) {
    const result = await addWithContent(creation, BOARD, BLOCK, type, null);
    assert(!result.ok && result.code === "not_allowed", type);
  }
  assertEquals(runs.length, 0);
});

Deno.test("content creation: first content is written and saved, then the run carries its group", async () => {
  const { creation, asked, runs, remembered } = fakes();
  const result = await addWithContent(
    creation,
    BOARD,
    BLOCK,
    FIXTURE_ROWS.type,
    null,
    MAKER,
    FIRST,
  );
  // The run's own answer comes back, with the person's undo depth and what Undo takes.
  assertEquals(result, {
    ok: true,
    seq: 1,
    history: { undo: 1, redo: 0, undoLabel: "Add a block" },
  });
  assertEquals(asked, [
    `create ${FIXTURE_ROWS.type} 1`,
    `open true ${ASSET} ${FIXTURE_ROWS.type}`,
    `edit token ${ASSET} tables linked`,
    "save",
    "run",
  ]);
  const link = runs[0]?.[6];
  assert(typeof link === "object" && link !== null);
  const group = Reflect.get(link, "group");
  assert(typeof group === "string" && group.length === 32);
  assertEquals(Reflect.get(link, "deps"), [{ document: ASSET, version: ["1@7"] }]);
  assertEquals(remembered, [`32 ${ASSET}`], "the group is remembered for undo");
});

Deno.test("content creation: a refused board run takes the first content back and answers the refusal", async () => {
  const { creation, asked, remembered } = fakes({ board: "refuses" });
  const result = await addWithContent(
    creation,
    BOARD,
    BLOCK,
    FIXTURE_ROWS.type,
    null,
    MAKER,
    FIRST,
  );
  assertEquals(result, {
    ok: false,
    code: "locked",
    message: "locked",
    history: { undo: 2, redo: 0 },
  });
  assertEquals(asked.at(-1), `undo token ${ASSET}`);
  assertEquals(remembered, [], "a group that never landed is not remembered");
});

Deno.test("content creation: content refused, unsaved or unopened sends no run", async () => {
  const cases: readonly [NonNullable<FakeOptions["content"]>, string][] = [
    ["refused", "invalid"],
    ["floor", "update_required"],
    ["unsaved", "not_ready"],
    ["unopened", "not_ready"],
  ];
  for (const [content, code] of cases) {
    const { creation, runs, remembered } = fakes({ content });
    const result = await addWithContent(
      creation,
      BOARD,
      BLOCK,
      FIXTURE_ROWS.type,
      null,
      MAKER,
      FIRST,
    );
    assertEquals(result.ok ? "ok" : result.code, code, content);
    assertEquals([runs.length, remembered.length], [0, 0], content);
  }
});
