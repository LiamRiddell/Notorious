/**
 * @module
 * Tests for the tools' typed errors (#1287, ADR-0321): each refusal is a standard class from
 * `@notorious/validation/errors` with its code, the tools' own classes extend the closest one,
 * and the words a person reads at the terminal stay as they were.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  ArgumentError,
  ArgumentOutOfRangeError,
  FormatError,
  LimitExceededError,
  NotoriousError,
} from "@notorious/validation/errors";
import { buildIco, pngSize } from "../ico.ts";
import { parseArguments, ScaffoldError } from "../migrationNew.ts";
import { NoticeError } from "../packageNotices.ts";
import { MAX_ZIP_ENTRIES, zipArchive } from "../zipArchive.ts";
import { formatTable } from "../terminal.ts";

Deno.test("tool errors: the tools' own classes extend the closest standard class", () => {
  const scaffold = new ScaffoldError("describe the change");
  assert(scaffold instanceof ArgumentError);
  assertEquals([scaffold.name, scaffold.code, scaffold.message], [
    "ScaffoldError",
    "argument.invalid",
    "describe the change",
  ]);
  const cause = new SyntaxError("Unexpected token");
  const notice = new NoticeError("the registry's answer is not JSON", cause);
  assert(notice instanceof FormatError);
  assertEquals([notice.name, notice.code, notice.cause], ["NoticeError", "data.malformed", cause]);
  assertEquals(new NoticeError("no cause").cause, undefined);
});

Deno.test("tool errors: a request migration:new cannot plan is a ScaffoldError, said in the same words", () => {
  const error = assertThrows(() => parseArguments(["--nonsense"]), ScaffoldError);
  assertEquals(error.message, "--nonsense is not an option of migration:new");
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => parseArguments([`--${word}`]), ArgumentError);
  }
});

Deno.test("tool errors: an icon of no PNG, or past its limits, is refused by class", () => {
  const notPng = assertThrows(() => pngSize(new Uint8Array(24)), FormatError);
  assertEquals(notPng.code, "data.malformed");
  // Boundary: no images and more than 64 are both outside the limits.
  assertThrows(() => buildIco([]), ArgumentOutOfRangeError);
  assertThrows(() => buildIco(Array.from({ length: 65 }, () => new Uint8Array(24))), ArgumentError);
});

Deno.test("tool errors: an archive past its entry limit, or with a bad name, is refused by class", async () => {
  const many = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, index) => ({
    name: `${index}.txt`,
    content: new Uint8Array(0),
  }));
  const tooMany = await assertRejects(() => zipArchive(many), LimitExceededError);
  assertEquals(tooMany.code, "limit.exceeded");
  const escaping = await assertRejects(
    () => zipArchive([{ name: "../outside.txt", content: new Uint8Array(1) }]),
    ArgumentError,
  );
  assert(escaping instanceof NotoriousError);
  const twice = await assertRejects(
    () =>
      zipArchive([
        { name: "a.txt", content: new Uint8Array(1) },
        { name: "A.TXT", content: new Uint8Array(1) },
      ]),
    ArgumentError,
  );
  assertEquals(twice.message, "A.TXT: two entries have this name");
});

Deno.test("tool errors: a value JSON cannot hold is shown by name in a table, never thrown", () => {
  const cyclic: Record<string, unknown> = {};
  cyclic["self"] = cyclic;
  const throwing = {
    get value(): never {
      throw new Error("a getter that throws");
    },
  };
  const rows = formatTable([{ cell: cyclic }, { cell: 10n }, { cell: throwing }]);
  assert(rows.some((row) => row.includes("(unreadable)")));
});
