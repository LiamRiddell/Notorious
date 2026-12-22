/**
 * @module
 * Block styles in every export format (#218): each kind's whole style, every field it takes set to
 * a value other than its default, is written to valid JSON Canvas and read back exactly; CSV
 * writes the style columns; a fill that is the kind's default writes no color; and a hostile
 * style is written as the kind's defaults in every format.
 */
import "#sticky-kind";
import { definitionOf, KNOWN_KINDS } from "./knownKinds.ts";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { STYLE_FIELDS } from "@notorious/protocol";
import {
  allowsValue,
  BLOCK_DEFINITIONS,
  type BlockDefinition,
  CSV_PLACE_COLUMNS,
  CSV_STYLE_COLUMNS,
  declarationOf,
  defaultsOf,
  type FieldDeclaration,
  paletteNames,
  readStyle,
} from "../blocks.ts";
import {
  type Block,
  BOARD_COLOR_LIGHT,
  boardToCsv,
  boardToJsonCanvas,
  boardToMarkdown,
  EXPORT_FORMATS,
  exportBoard,
  importJsonCanvas,
} from "../module.ts";
import { jsonCanvasProblem } from "./jsonCanvasSpecification.ts";
import { block, boardOf, SAMPLES } from "./kindSamples.ts";

/**
 * A value the declaration allows other than its default, or undefined when it allows only that.
 */
function otherValue(declaration: FieldDeclaration): unknown {
  const candidates: unknown[] = declaration.type === "color"
    ? ["#123456", ...paletteNames(declaration.palette)]
    : declaration.type === "number"
    ? [declaration.minimum + declaration.step, declaration.maximum, declaration.minimum]
    : declaration.type === "toggle"
    ? [true, false]
    : [...declaration.choices];
  return candidates.find((value) =>
    value !== declaration.default && allowsValue(declaration, value)
  );
}

/**
 * A block of `definition`'s kind with every style field it takes set to another value than its
 * default, read through the kind as an edit reads it.
 */
function fullyStyled(definition: BlockDefinition): Block {
  const wanted: Record<string, unknown> = {};
  for (const field of STYLE_FIELDS) {
    const declaration = declarationOf(definition.style, field);
    const value = declaration === undefined ? undefined : otherValue(declaration);
    if (value !== undefined) wanted[field] = value;
  }
  const kind = definition.kind;
  const sample = SAMPLES[kind];
  // The sample's own style (a shape's outline) gives way to the full one.
  return block({ id: `${kind}-1`, kind, ...sample, style: readStyle(definition, wanted) });
}

Deno.test("style formats: every kind's whole style goes to valid JSON Canvas and back", () => {
  for (const definition of KNOWN_KINDS.map(definitionOf)) {
    const styled = fullyStyled(definition);
    const file = boardToJsonCanvas(boardOf([styled]));
    assertEquals(jsonCanvasProblem(file), null, definition.kind);
    const imported = importJsonCanvas(file);
    assert(imported.ok, definition.kind);
    assertEquals(imported.blocks[0]?.kind, definition.kind);
    assertEquals(imported.blocks[0]?.style ?? {}, styled.style, definition.kind);
  }
});

Deno.test("style formats: CSV writes each kind's style columns, defaults where none is set", () => {
  const styled = [
    block({
      id: "n",
      kind: "note",
      style: { fill: "pink", border: "#102030", borderStyle: "dashed", fontSize: 18 },
    }),
    block({ id: "s", kind: "sticky", y: 10 }),
  ];
  const files = boardToCsv(boardOf(styled));
  const header = [...CSV_PLACE_COLUMNS, ...CSV_STYLE_COLUMNS];
  const note = files.find((file) => file.name === "Notes.csv")?.text ?? "";
  assert(note.includes(header.map((name) => `"${name}"`).join(",")), note);
  const cells = (text: string) =>
    text.split("\r\n")[1]?.split(",").slice(CSV_PLACE_COLUMNS.length, header.length) ?? [];
  const noteCells = cells(note);
  assertEquals(noteCells[0], `"${BOARD_COLOR_LIGHT.pink}"`);
  assertEquals(noteCells[2], '"#102030"');
  assertEquals(noteCells[3], '"dashed"');
  assertEquals(noteCells[7], '"18"');
  // A sticky with no style writes its kind's defaults.
  const sticky = cells(files.find((file) => file.name === "Stickies.csv")?.text ?? "");
  const defaults = defaultsOf(definitionOf("sticky"));
  assertEquals(sticky[6], `"${defaults.fontFamily ?? ""}"`);
  // A field the kind does not take is an empty cell: a sticky has no border style.
  assertEquals(sticky[3], '""');
});

Deno.test("style formats: a fill that is the kind's default writes no color", () => {
  for (const kind of KNOWN_KINDS) {
    const definition = definitionOf(kind);
    const fill = defaultsOf(definition).fill;
    if (fill === undefined) continue;
    const plain = block({ id: "p", kind, ...SAMPLES[kind] });
    const same = block({ id: "p", kind, ...SAMPLES[kind], style: { fill } });
    const nodeOf = (item: Block) => JSON.parse(boardToJsonCanvas(boardOf([item]))).nodes[0];
    assertEquals(nodeOf(same)["color"], nodeOf(plain)["color"], kind);
  }
});

Deno.test("style formats: a frame's group carries its fill", () => {
  const frame = block({ id: "f", kind: "frame", style: { fill: "#1a2b3c" } });
  const node = JSON.parse(boardToJsonCanvas(boardOf([frame]))).nodes[0];
  assertEquals([node.type, node.color], ["group", "#1a2b3c"]);
});

/**
 * Stored styles no kind takes: prototype words, values out of range or of the wrong type, script
 * and markup in a color, and fields that are no style field.
 */
function hostileStyles(): unknown[] {
  return [
    JSON.parse('{"__proto__": {"fill": "pink"}, "constructor": "x"}'),
    { fill: "javascript:alert(1)", border: "</style><script>", textColor: "url(x)" },
    { fontSize: 1e309, borderWidth: -4, fillOpacity: Number.NaN },
    { fill: "#12345", fontFamily: "Comic Sans", borderStyle: "wavy" },
    { evil: true, ...Object.fromEntries(TEXT_EDGES.map((text) => [text, text])) },
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: "pink" })),
  ];
}

Deno.test("style formats: hostile: a stored style no kind takes is written as the defaults", async () => {
  await expectPrototypeUntouched(() => {
    for (const style of hostileStyles()) {
      for (const kind of KNOWN_KINDS) {
        // A style read from a newer or broken file can hold anything, so it goes in unchecked.
        const stored: Block = Reflect.apply(block, undefined, [
          { id: "h", kind, ...SAMPLES[kind], style },
        ]);
        const plain = block({ id: "h", kind, ...SAMPLES[kind], style: {} });
        for (const format of EXPORT_FORMATS) {
          assertEquals(
            exportBoard(boardOf([stored]), format),
            exportBoard(boardOf([plain]), format),
            `${kind} ${format} ${JSON.stringify(style)}`,
          );
        }
      }
    }
  });
});

Deno.test("style formats: Markdown keeps the text unchanged whatever the style", () => {
  const plain = block({ id: "n", kind: "note", title: "Plan", text: "a = 1\nb = 2" });
  const styled = { ...plain, style: readStyle(BLOCK_DEFINITIONS.note, { fill: "pink" }) };
  const [written] = boardToMarkdown(boardOf([styled]));
  const [unstyled] = boardToMarkdown(boardOf([plain]));
  assert(written?.text.endsWith(unstyled?.text ?? "x"), written?.text);
  assertFalse(unstyled?.text.includes("---"));
});
