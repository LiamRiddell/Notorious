import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { aliasingsOf, TOKEN_FILES, writeTokenPick } from "../tokenPick.ts";

type Picked = Parameters<typeof aliasingsOf>[0] & object;

function picked(
  declarations: { property: string; value: string }[],
  selector = "&",
  props: Picked["props"] = [],
): Picked {
  return {
    title: "A",
    rationale: { changed: "x", why: "y", accessibility: "z" },
    props,
    rules: [{ selector, declarations }],
  };
}

const JSON_TEXT = [
  "{",
  '  "tokens": [',
  "    {",
  '      "name": "radius-sticky",',
  '      "value": "6px",',
  '      "usage": "Stickies."',
  "    },",
  "    {",
  '      "name": "radius-xl",',
  '      "value": "14px",',
  '      "usage": "Cards."',
  "    },",
  "    {",
  '      "name": "selection",',
  '      "value": {',
  '        "light": "#3859ff",',
  '        "dark": "#6b84ff"',
  "      },",
  '      "usage": "Ring."',
  "    },",
  "    {",
  '      "name": "selection-soft",',
  '      "value": "{selection}",',
  '      "usage": "Soft."',
  "    }",
  "  ]",
  "}",
].join("\n");

const CSS_TEXT = [
  ':root, [data-theme="light"] {',
  "  --selection: #3859ff;",
  "}",
  '[data-theme="dark"] {',
  "  --selection: #6b84ff;",
  "}",
  ":root {",
  "  --radius-sticky: 6px;",
  "  --radius-xl: 14px;",
  "}",
  "",
].join("\n");

async function withRepository(
  run: (root: string) => Promise<void>,
  endOfLine = "\n",
): Promise<void> {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${root}/packages/ui/tokens`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/${TOKEN_FILES.source}`,
      JSON_TEXT.replaceAll("\n", endOfLine),
    );
    await Deno.writeTextFile(
      `${root}/${TOKEN_FILES.compiled}`,
      CSS_TEXT.replaceAll("\n", endOfLine),
    );
    await run(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("writeTokenPick aliases a plain token in the source and the compiled file", async () => {
  await withRepository(async (root) => {
    const result = await writeTokenPick(
      root,
      picked([{ property: "--radius-sticky", value: "var(--radius-xl)" }]),
    );
    assert(result !== null);
    assertEquals(result.files, [TOKEN_FILES.source, TOKEN_FILES.compiled]);
    const json = await Deno.readTextFile(`${root}/${TOKEN_FILES.source}`);
    assertStringIncludes(json, '"name": "radius-sticky",\n      "value": "14px",');
    assertStringIncludes(
      await Deno.readTextFile(`${root}/${TOKEN_FILES.compiled}`),
      "--radius-sticky: 14px;",
    );
    // The entry still parses and its usage line is kept.
    assertEquals(JSON.parse(json).tokens[0].usage, "Stickies.");
  });
});

Deno.test("writeTokenPick replaces a light and dark pair and every theme line, keeping CRLF", async () => {
  await withRepository(async (root) => {
    const result = await writeTokenPick(
      root,
      picked([{ property: "--selection", value: "var(--radius-xl)" }]),
    );
    assert(result !== null);
    const css = await Deno.readTextFile(`${root}/${TOKEN_FILES.compiled}`);
    assertEquals(css.match(/--selection: 14px;/g)?.length, 2);
    assert(css.includes("\r\n"));
    assert(!/[^\r]\n/.test(css));
    const json = await Deno.readTextFile(`${root}/${TOKEN_FILES.source}`);
    assert(!json.includes("#3859ff"));
    assertEquals(JSON.parse(json).tokens[2].value, { light: "14px", dark: "14px" });
  }, "\r\n");
});

Deno.test("writeTokenPick writes nothing when it cannot be exact", async () => {
  await withRepository(async (root) => {
    const before = await Deno.readTextFile(`${root}/${TOKEN_FILES.source}`);
    const refused = [
      // A token with one value cannot take a light and dark pair.
      picked([{ property: "--radius-sticky", value: "var(--selection)" }]),
      // A target the source does not hold.
      picked([{ property: "--radius-sticky", value: "var(--radius-missing)" }]),
      // A token the compiled file does not set.
      picked([{ property: "--radius-xl", value: "var(--radius-sticky)" }, {
        property: "--nothing",
        value: "var(--radius-sticky)",
      }]),
      // Not a token alias, another selector, props, an empty rule list.
      picked([{ property: "--radius-sticky", value: "12px" }]),
      picked([{ property: "--radius-sticky", value: "var(--radius-xl)" }], ".other"),
      picked([{ property: "--radius-sticky", value: "var(--radius-xl)" }], "&", [
        { component: "Button", prop: "variant", value: "outline" },
      ]),
      picked([{ property: "--radius-sticky", value: "var(--radius-sticky)" }]),
      picked([{ property: "border-radius", value: "var(--radius-xl)" }]),
    ];
    for (const variation of refused) assertEquals(await writeTokenPick(root, variation), null);
    assertEquals(await Deno.readTextFile(`${root}/${TOKEN_FILES.source}`), before);
    assertEquals(await Deno.readTextFile(`${root}/${TOKEN_FILES.compiled}`), CSS_TEXT);
  });
});

Deno.test("a prototype word or a look-alike name is never written", async () => {
  await withRepository(async (root) => {
    for (const word of PROTOTYPE_WORDS) {
      for (
        const variation of [
          picked([{ property: `--${word}`, value: "var(--radius-xl)" }]),
          picked([{ property: "--radius-sticky", value: `var(--${word})` }]),
        ]
      ) {
        assertEquals(await writeTokenPick(root, variation), null);
      }
    }
    assertEquals(
      aliasingsOf(picked([{ property: "--r\u0430dius-sticky", value: "var(--radius-xl)" }])),
      null,
    );
    assertEquals(
      aliasingsOf(picked([{ property: "--radius-sticky", value: "var(--radius-xl) !important" }])),
      null,
    );
    assertEquals(await Deno.readTextFile(`${root}/${TOKEN_FILES.compiled}`), CSS_TEXT);
  });
});

Deno.test("writeTokenPick answers null when the token files are missing", async () => {
  const root = await Deno.makeTempDir();
  try {
    assertEquals(
      await writeTokenPick(
        root,
        picked([{ property: "--radius-sticky", value: "var(--radius-xl)" }]),
      ),
      null,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("writeTokenPick gives each theme block its own value and follows an alias to the literal", async () => {
  await withRepository(async (root) => {
    // radius-sticky is one value; selection-soft aliases selection, a light and dark pair, so a pair
    // cannot go in. A pair token takes another pair, light with light and dark with dark.
    const json = JSON_TEXT.replace(
      '"name": "radius-xl",\n      "value": "14px"',
      '"name": "radius-xl",\n      "value": "{selection}"',
    );
    await Deno.writeTextFile(`${root}/${TOKEN_FILES.source}`, json);
    assertEquals(
      await writeTokenPick(
        root,
        picked([{ property: "--radius-sticky", value: "var(--radius-xl)" }]),
      ),
      null,
    );
    await Deno.writeTextFile(`${root}/${TOKEN_FILES.source}`, JSON_TEXT);
    const done = await writeTokenPick(
      root,
      picked([{ property: "--selection", value: "var(--selection-soft)" }]),
    );
    assert(done !== null);
    const css = await Deno.readTextFile(`${root}/${TOKEN_FILES.compiled}`);
    assertStringIncludes(css, "--selection: #3859ff;");
    assertStringIncludes(css, "--selection: #6b84ff;");
  });
});

Deno.test("writeTokenPick leaves a source that is not JSON to the agent and writes nothing", async () => {
  await withRepository(async (root) => {
    await Deno.writeTextFile(`${root}/${TOKEN_FILES.source}`, "{ not json");
    const result = await writeTokenPick(
      root,
      picked([{ property: "--radius-sticky", value: "var(--radius-xl)" }]),
    );
    assertEquals(result, null);
    assertEquals(await Deno.readTextFile(`${root}/${TOKEN_FILES.compiled}`), CSS_TEXT);
  });
});
