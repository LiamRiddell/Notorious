/**
 * @module
 * The `notorious/no-type-assertions` lint rule (ADR-0075) reports every type and non-null
 * assertion in a `.tsx` file and nothing else: not `as const`, not the word "as" in a
 * component's text, a string or a comment, and nothing in a `.ts` file, which the style check
 * reads instead. Each finding names what to write instead.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import plugin, { isConstType, MESSAGES, readsFile, RULE_NAME } from "../lint/noTypeAssertions.ts";

/**
 * The rule's findings in `source`, as the message and the text each one covers.
 */
function findings(source: string, fileName = "component.tsx"): string[][] {
  return Deno.lint.runPlugin(plugin, fileName, source).map((diagnostic) => [
    diagnostic.message === MESSAGES.cast ? "cast" : "non-null",
    source.slice(diagnostic.range[0], diagnostic.range[1]),
  ]);
}

Deno.test("no type assertions: a cast, a double cast and a non-null assertion are each found", () => {
  assertEquals(findings("const a = value as Shape;"), [["cast", "value as Shape"]]);
  assertEquals(findings("const a = value as unknown as Shape;"), [
    ["cast", "value as unknown as Shape"],
    ["cast", "value as unknown"],
  ]);
  assertEquals(findings("const a = list[0]!.name;"), [["non-null", "list[0]!"]]);
  // `<Shape>value` cannot be written in a .tsx file: there it opens an element.
  assertEquals(Deno.lint.runPlugin(plugin, "a.ts", "const a = <Shape>value;"), []);
});

Deno.test("no type assertions: as const, satisfies and typed values are not assertions", () => {
  assertEquals(findings("const a = ['x', 'y'] as const;"), []);
  assertEquals(findings("const a = { x: 1 } satisfies Shape;"), []);
  assertEquals(findings("const a: Shape = { x: 1 };"), []);
  assertEquals(findings("const same = a !== b; const not = !value;"), []);
});

Deno.test("no type assertions: the word as in text, strings and comments is not code", () => {
  const source = [
    "// keep this as Shape",
    "const label = 'Save as PDF';",
    "const Row = () => <p>Export as Markdown! Then open it as text</p>;",
    "const note = `typed as ${kind}`;",
  ].join("\n");
  assertEquals(findings(source), []);
  assertEquals(findings("const Row = () => <p title={value as string}>x</p>;"), [
    ["cast", "value as string"],
  ]);
});

Deno.test("no type assertions: only .tsx files are read; .ts stays with the style check", () => {
  assertEquals(findings("const a = value as Shape;", "module.ts"), []);
  assertEquals(findings("const a = value!;", "module.ts"), []);
  assertEquals(findings("const a = value as Shape;", "Component.TSX").length, 1);
  assert(readsFile("packages/app/src/app.tsx"));
  assert(!readsFile("packages/app/src/app.ts"));
  assert(!readsFile("tsx"));
  assert(!readsFile(""));
});

Deno.test("no type assertions: the plugin names the rule as deno.json and the reports use it", () => {
  assertEquals(plugin.name, "notorious");
  assertEquals(Object.keys(plugin.rules), [RULE_NAME]);
  const [diagnostic] = Deno.lint.runPlugin(plugin, "a.tsx", "const a = b as C;");
  assertEquals(diagnostic?.id, "notorious/no-type-assertions");
  assert(Object.isFrozen(MESSAGES));
});

Deno.test("isConstType: only the const of as const", () => {
  const typeOf = (source: string) => {
    const types: boolean[] = [];
    const probe: Deno.lint.Plugin = {
      name: "probe",
      rules: {
        types: {
          create: () => ({
            TSAsExpression: (node) => void types.push(isConstType(node.typeAnnotation)),
          }),
        },
      },
    };
    Deno.lint.runPlugin(probe, "a.tsx", source);
    return types;
  };
  assertEquals(typeOf("a as const; b as Const; c as constant; d as string; e as typeof f;"), [
    true,
    false,
    false,
    false,
    false,
  ]);
});

Deno.test("no type assertions: hostile: names and text of any kind are read as code or text", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      // A word that names an inherited property is a type name like any other.
      const name = /^[A-Za-z_$][\w$]*$/.test(word) ? word : "Shape";
      assertEquals(findings(`const a = value as ${name};`).length, 1, word);
      assertEquals(findings(`const ${name === "Shape" ? "a" : name} = 1;`), [], word);
    }
    for (const text of TEXT_EDGES) {
      assertEquals(findings(`const a = ${JSON.stringify(text)};`), [], JSON.stringify(text));
    }
  });
});

Deno.test("no type assertions: a file of 10,000 assertions is read quickly and wholly", () => {
  const source = Array.from({ length: 10_000 }, (_, index) => `const a${index} = b as C;`)
    .join("\n");
  const start = performance.now();
  assertEquals(findings(source).length, 10_000);
  assertFasterThan(performance.now() - start, 5_000, "10,000 findings took over five seconds");
});
