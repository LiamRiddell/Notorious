/**
 * A table row's files as commands (#1411): `vault.file.store` and `app.table.file.save` read
 * what the page and an agent send and refuse hostile input by its field; the attach, move and
 * remove plans change only the row's files, in one edit; the page's Attach files and Download
 * take a table, a row and a blob, and nothing else. The plans are the tables plugin's
 * (ADR-0389), planned here against a real board with the app's composition joined.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { TableData } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { APP_COMMANDS, createRegistry, VAULT_COMMANDS } from "@notorious/commands";
import {
  checkGivenFiles,
  planFileMove,
  planRowAttach,
  TABLE_FILE_INPUT,
  TABLE_ROW_INPUT,
  TABLES_COMMANDS,
} from "@notorious/plugin-tables/commands";

const BOARD = "01JB8Q00000000000000000BRD";
const registry = createRegistry([TABLES_COMMANDS]);
const PICTURE = `${"a".repeat(64)}.png`;
const PAPER = `${"b".repeat(64)}.pdf`;

/**
 * A board with table t of one row, r1, holding a picture (its cover) and a PDF.
 */
function board(): Board {
  const table: TableData = {
    columns: [{ id: "name", name: "Name", type: "text", order: "V1" }],
    rows: [{
      id: "r1",
      order: "V1",
      cells: {},
      files: [
        { asset: PICTURE, name: "site.png", bytes: 10, width: 4, height: 3, cover: true },
        { asset: PAPER, name: "plan.pdf", bytes: 20 },
      ],
    }],
  };
  const made = Board.create();
  made.addBlock({ id: "t", kind: "table", x: 0, y: 0, w: 480, h: 220, table });
  return made;
}

Deno.test("vault.file.store: a file's bytes as base64 and its name, offered to every agent that writes", () => {
  const store = VAULT_COMMANDS.find((each) => each.name === "vault.file.store");
  assert(store !== undefined);
  assertEquals(store.anyScope, true);
  for (const input of [{ data: "", name: "empty.txt" }, { data: "JVBERi0=", name: "a.pdf" }]) {
    assertEquals(check(store.input, input), { ok: true, value: input });
  }
});

Deno.test("hostile: vault.file.store refuses what is not base64 and a name that is empty or huge", async () => {
  const store = VAULT_COMMANDS.find((each) => each.name === "vault.file.store");
  assert(store !== undefined);
  await expectPrototypeUntouched(() => {
    const inputs: unknown[] = [
      { data: "abc", name: "a.txt" },
      { data: "ab$=", name: "a.txt" },
      { data: "AAAA", name: "" },
      { data: "AAAA", name: "x".repeat(1_025) },
      { data: "AAAA" },
      ...PROTOTYPE_WORDS.map((word) => ({ data: "AAAA", name: "a.txt", [word]: 1 })),
    ];
    for (const input of inputs) assert(!check(store.input, input).ok, JSON.stringify(input));
  });
});

Deno.test("app.table.file.save: a plain name ending in an extension, in a chosen folder", () => {
  const save = APP_COMMANDS.find((each) => each.name === "app.table.file.save");
  assert(save !== undefined);
  const input = {
    board: BOARD,
    table: "t",
    row: "r1",
    asset: PAPER,
    folder: "D:\\Downloads",
    fileName: "plan.pdf",
  };
  assertEquals(check(save.input, input), { ok: true, value: input });
});

Deno.test("hostile: app.table.file.save refuses names that climb, hide or carry a drive, and blobs that are no row file's", () => {
  const save = APP_COMMANDS.find((each) => each.name === "app.table.file.save");
  assert(save !== undefined);
  const base = { board: BOARD, table: "t", row: "r1", asset: PAPER, folder: "D:\\x" };
  for (
    const fileName of [
      "../plan.pdf",
      "..\\plan.pdf",
      "C:plan.pdf",
      "plan.pdf.",
      "plan",
      ".pdf",
      "pl\u0000an.pdf",
      "plan\u202efdp.exe",
      "pl\u200ban.pdf",
      `${"x".repeat(201)}.pdf`,
    ]
  ) {
    assert(!check(save.input, { ...base, fileName }).ok, fileName);
  }
  for (const asset of ["../../etc/passwd", `${"a".repeat(64)}.exe`, `${"A".repeat(64)}.pdf`]) {
    assert(!check(save.input, { ...base, asset, fileName: "x.pdf" }).ok, asset);
  }
  assert(!check(save.input, { ...base, row: "__proto__", fileName: "x.pdf" }).ok);
});

Deno.test("page inputs: Attach files and Download name a table, a row and a blob only", () => {
  assertEquals(TABLE_ROW_INPUT.read({ block: "t", row: "r1" }, "input"), { block: "t", row: "r1" });
  assertEquals(
    TABLE_FILE_INPUT.read({ block: "t", row: "r1", asset: PAPER }, "input").asset,
    PAPER,
  );
  assertThrows(() => TABLE_FILE_INPUT.read({ block: "t", row: "r1", asset: "x.pdf" }, "input"));
  assertThrows(() => TABLE_ROW_INPUT.read({ block: "t", row: "a.b" }, "input"));
  assert(registry.get("app.table.row.attach") !== undefined);
  assert(registry.get("app.table.file.download") !== undefined);
});

Deno.test("attach: appends in order, leaves out what the row holds, and refuses past twenty", () => {
  const made = board();
  const operations = planRowAttach(made, {
    id: "t",
    row: "r1",
    files: [{ asset: PAPER, name: "again.pdf", bytes: 20 }, {
      asset: `${"c".repeat(64)}.csv`,
      name: "list.csv",
      bytes: 3,
    }],
  });
  assertEquals(operations.length, 1);
  const [edit] = operations;
  assert(edit?.action === "tableEdit" && edit.edit.change === "files");
  assertEquals(edit.edit.files.map((file) => file.name), ["site.png", "plan.pdf", "list.csv"]);
  assertEquals(edit.edit.files[0]?.cover, true);
  // Every file held already: nothing to change.
  assertEquals(
    planRowAttach(made, { id: "t", row: "r1", files: [{ asset: PAPER, name: "p", bytes: 1 }] }),
    [],
  );
  const many = Array.from({ length: 19 }, (_, at) => ({
    asset: `${(at + 16).toString(16).repeat(32)}.bin`,
    name: `${at}.bin`,
    bytes: 1,
  }));
  assertThrows(() => planRowAttach(made, { id: "t", row: "r1", files: many }), Error, "at most 20");
});

Deno.test("hostile: names that hide, sizes on a file that is no picture, a blob twice", () => {
  assertThrows(() => checkGivenFiles([{ asset: PAPER, name: "a\u202eb.pdf" }], "files"));
  assertThrows(() => checkGivenFiles([{ asset: PAPER, name: "..\\a.pdf" }], "files"));
  assertThrows(() => checkGivenFiles([{ asset: PAPER, name: "a.pdf", width: 3 }], "files"));
  assertThrows(() =>
    checkGivenFiles([{ asset: PAPER, name: "a.pdf" }, { asset: PAPER, name: "b.pdf" }], "files")
  );
  checkGivenFiles([{ asset: PICTURE, name: "a.png", width: 3, height: 2 }], "files");
});

Deno.test("move: a file goes to its place, the others keep their order; none moved is no edit", () => {
  const made = board();
  const [edit] = planFileMove(made, { id: "t", row: "r1", asset: PICTURE, to: 1 });
  assert(edit?.action === "tableEdit" && edit.edit.change === "files");
  assertEquals(edit.edit.files.map((file) => file.asset), [PAPER, PICTURE]);
  assertEquals(planFileMove(made, { id: "t", row: "r1", asset: PICTURE, to: 0 }), []);
  assertThrows(
    () => planFileMove(made, { id: "t", row: "r1", asset: `${"e".repeat(64)}.png`, to: 0 }),
    Error,
    "holds no file",
  );
});
