/**
 * @module
 *
 * The `control-states` rule (#4181, ADR-0692): what it says about a gap, where it points, and that
 * the shipped sheet passes only because each part's rule is there.
 */
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { IOError } from "@notorious/validation/errors";
import type { OwedStates } from "../../packages/ui/src/kitStatesOwed.ts";
import { checkControlStates, readShippedSheet } from "../style/controlStates.ts";
import { REPOSITORY_ROOT } from "../style/main.ts";

const NOTHING_OWED: OwedStates = new Map();

Deno.test("A new part without a pressed rule", async () => {
  // The shipped sheet, plus a part with a button and no row in the pressed table.
  const sheet = await readShippedSheet(REPOSITORY_ROOT);
  const found = checkControlStates(`${sheet}\n.nui-new-part__button:hover { color: red; }`);
  assertEquals(found.length, 1);
  // An error, not a warning: a severity would let the check pass.
  assertEquals(found[0]?.rule, "control-states");
  assertEquals(found[0]?.severity, undefined);
  assertEquals(found[0]?.path, "packages/ui/src/kitPressed.ts");
  assertStringIncludes(found[0]?.message ?? "", ".nui-new-part__button has no pressed rule");
});

Deno.test("the shipped sheet has no control without a state or a reason", async () => {
  assertEquals(checkControlStates(await readShippedSheet(REPOSITORY_ROOT)), []);
});

Deno.test("a part whose held rules are taken out of the shipped sheet is named", async () => {
  const sheet = await readShippedSheet(REPOSITORY_ROOT);
  for (const part of ["nui-select", "nui-tool-flyout__row", "nui-tool-flyout__tile"]) {
    // Every held rule of the part goes, and no other part's.
    const held = new RegExp(`\\.${part}(?![\\w-])[^{},]*:is\\(:active[^{}]*\\{[^{}]*\\}`, "g");
    assert(held.test(sheet), `${part} has a held rule to take out`);
    const found = checkControlStates(sheet.replace(held, `.${part} {}`));
    assert(found.some((one) => one.message.startsWith(`.${part} has no pressed rule`)), part);
  }
});

Deno.test("a reason the sheet no longer needs points at the list", () => {
  const owed: OwedStates = new Map([["nui-gone", { press: { kind: "owed", reason: "Old." } }]]);
  const found = checkControlStates("", owed);
  assertEquals(found.map((one) => one.path), ["packages/ui/src/kitStatesOwed.ts"]);
  assertStringIncludes(found[0]?.message ?? "", ".nui-gone");
});

Deno.test("an empty sheet with nothing owed has no gap", () => {
  assertEquals(checkControlStates("", NOTHING_OWED), []);
});

Deno.test("a kit sheet that is not there is an error, never a pass", async () => {
  const empty = await Deno.makeTempDir();
  try {
    const error = await assertRejects(() => readShippedSheet(empty), IOError);
    assertStringIncludes(error.message, "bundle.css");
  } finally {
    await Deno.remove(empty, { recursive: true });
  }
});
