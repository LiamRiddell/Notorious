/**
 * The type stripper and the compiled engine (ADR-0413): types become blank space with every line
 * kept, TypeScript that has no JavaScript of its own is refused by its line, and QuickJS's bytes
 * are compiled only when they match their SHA-256.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { FormatError } from "@notorious/validation/errors";
import { CheckerStripper, compileChecked, compiledQuickjs } from "../module.ts";
import { lineAt, stripTypes } from "../src/checker/blankSpaceStripper.ts";

Deno.test("checker: types are blanked and every line and column is kept", () => {
  const source = "const a: number = 1;\ninterface B { c: string }\nconst d = a as number;";
  const answer = stripTypes(source);
  assert(answer.ok);
  if (!answer.ok) return;
  assertEquals(answer.code.length, source.length);
  assertEquals(answer.code.split("\n").length, 3);
  assert(!answer.code.includes("interface"));
});

Deno.test("checker: an enum, a namespace and a parameter property are refused by their line", () => {
  for (
    const [source, line] of [["\n\nenum A { B }", 3], ["namespace N { export const a = 1; }", 1], [
      "class P {\n  constructor(private x: number) {}\n}",
      2,
    ]] as const
  ) {
    const answer = stripTypes(source);
    assertEquals(answer.ok, false, source);
    if (!answer.ok && "line" in answer) assertEquals(answer.line, line, source);
  }
});

Deno.test("checker: hostile text is stripped calmly", () => {
  for (
    const source of ["", "\u0000", "/*", "`${", "</script>", "x".repeat(65_536), "\u202e\u200b"]
  ) {
    const answer = stripTypes(source);
    assert(typeof answer.ok === "boolean");
  }
  assertEquals(lineAt("a\n\n  b", 2), 3);
  assertEquals(lineAt("a", 99), 1);
});

Deno.test("checker: the worker strips a script, and starts again after it is closed", async () => {
  const stripper = new CheckerStripper();
  try {
    const first = await stripper.strip("const a: number = 1;");
    assert(first.ok);
    stripper.close();
    const again = await stripper.strip("let b: string = 'x';");
    assert(again.ok);
  } finally {
    stripper.close();
  }
});

Deno.test("engine: changed bytes are refused, the shipped ones compile once", async () => {
  await assertRejects(() => compileChecked(new Uint8Array([0, 97, 115, 109]), "00"), FormatError);
  const first = await compiledQuickjs();
  assert(first instanceof WebAssembly.Module);
  assertEquals(await compiledQuickjs(), first);
});
