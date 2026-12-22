/**
 * @module
 * The Mermaid adapter (#1263, ADR-0334) with a stand-in library, since Mermaid needs a page to lay
 * text out (the Storybook stories draw real diagrams): it loads the library once and only when a
 * diagram is drawn, draws with the strict settings in the theme asked, one drawing at a time,
 * answers a source Mermaid refuses as its problem and line, refuses an unsafe drawing, and turns a
 * library that cannot load into an `IOError` that the next drawing recovers from.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { IOError } from "@notorious/validation/errors";
import { TEXT_EDGES } from "#test-kit";
import {
  LOCKED_SETTINGS,
  MERMAID_TEXT_LIMIT,
  type MermaidLibrary,
  MermaidRenderer,
  type MermaidSettings,
  mermaidSettings,
} from "../mermaid.ts";
import { DIAGRAM_THEMES, UNSAFE_DRAWING } from "../module.ts";

/**
 * A drawing as Mermaid writes one.
 */
const SVG = '<svg width="100%" style="max-width: 120px;" viewBox="0 0 120 80"><text>a</text></svg>';

/**
 * A stand-in library that records what it was asked and answers `answer` for each source.
 */
function fakeLibrary(answer: (source: string) => Promise<string> | string = () => SVG) {
  // What it was configured with and asked to draw, and how many drawings were open at once.
  const settings: MermaidSettings[] = [];
  const drawn: { id: string; source: string; theme: string }[] = [];
  let loads = 0;
  let open = 0;
  let most = 0;
  // Each drawing stays open across a turn of the event loop, so two at once would be seen.
  const library: MermaidLibrary = {
    initialize: (config) => settings.push(config),
    render: async (id, source) => {
      open += 1;
      most = Math.max(most, open);
      try {
        drawn.push({ id, source, theme: settings.at(-1)?.theme ?? "" });
        await Promise.resolve();
        return { svg: await answer(source), diagramType: "flowchart-v2" };
      } finally {
        open -= 1;
      }
    },
  };
  return {
    load: () => {
      loads += 1;
      return Promise.resolve(library);
    },
    settings,
    drawn,
    loads: () => loads,
    most: () => most,
  };
}

Deno.test("mermaid adapter: loads the library on the first drawing only, and draws sized SVG", async () => {
  const fake = fakeLibrary();
  const renderer = new MermaidRenderer(fake.load);
  assertEquals([renderer.language, fake.loads()], ["mermaid", 0]);
  const first = await renderer.draw({ source: "flowchart LR\n a --> b", theme: "light" });
  await renderer.draw({ source: "flowchart LR\n b --> c", theme: "dark" });
  assertEquals(fake.loads(), 1);
  assert(first.ok);
  assertEquals([first.diagram.width, first.diagram.height, first.diagram.type], [
    120,
    80,
    "flowchart-v2",
  ]);
  assert(first.diagram.svg.startsWith('<svg width="120" height="80"'), first.diagram.svg);
  assertEquals(fake.drawn.map((each) => each.theme), ["default", "dark"]);
  // Each drawing has an id of its own.
  assertEquals(new Set(fake.drawn.map((each) => each.id)).size, 2);
});

Deno.test("mermaid adapter: every drawing is made with the strict settings, locked", async () => {
  const fake = fakeLibrary();
  const renderer = new MermaidRenderer(fake.load);
  await renderer.draw({ source: 'pie\n "a" : 1', theme: "dark" });
  const settings = fake.settings[0];
  assertEquals(settings, mermaidSettings("dark"));
  assertEquals(settings?.securityLevel, "strict");
  assertEquals(settings?.htmlLabels, false);
  assertEquals(settings?.maxTextSize, MERMAID_TEXT_LIMIT);
  const locked = ["securityLevel", "htmlLabels", "maxTextSize", "maxEdges", "secure"];
  // The raw style a directive could load a font or a sheet through (#1412).
  for (const name of [...locked, "themeCSS", "fontFamily", "altFontFamily"]) {
    assert(LOCKED_SETTINGS.includes(name), name);
    assert(settings?.secure.includes(name), name);
  }
  for (const theme of DIAGRAM_THEMES) {
    assertEquals(mermaidSettings(theme).darkMode, theme === "dark");
  }
});

Deno.test("mermaid adapter: one drawing at a time, in the order asked", async () => {
  const fake = fakeLibrary();
  const renderer = new MermaidRenderer(fake.load);
  const sources = Array.from({ length: 6 }, (_, index) => `flowchart LR\n a${index} --> b`);
  const outcomes = await Promise.all(
    sources.map((source) => renderer.draw({ source, theme: "light" })),
  );
  assertEquals(fake.most(), 1);
  assertEquals(fake.drawn.map((each) => each.source), sources);
  assert(outcomes.every((outcome) => outcome.ok));
});

Deno.test("mermaid adapter: a source Mermaid refuses is answered as its problem and line", async () => {
  const parseError = Object.assign(
    new Error("Parse error on line 2:\n...--> \n---^\nExpecting 'NODE'"),
    {
      hash: { loc: { first_line: 2, first_column: 3 } },
    },
  );
  const fake = fakeLibrary(() => Promise.reject(parseError));
  const renderer = new MermaidRenderer(fake.load);
  const outcome = await renderer.draw({ source: "flowchart LR\n a -->", theme: "light" });
  assertEquals(outcome, {
    ok: false,
    problem: { message: "Parse error: Expecting 'NODE'", line: 2, column: 4 },
  });
  // The place is the source's own: past a comment line Mermaid reads without.
  const commented = await renderer.draw({
    source: "%% steps\nflowchart LR\n a -->",
    theme: "light",
  });
  assertEquals(commented.ok ? null : [commented.problem.line, commented.problem.column], [3, 4]);
  // The next drawing is made as usual.
  const fine = fakeLibrary();
  assert((await new MermaidRenderer(fine.load).draw({ source: "pie", theme: "light" })).ok);
});

Deno.test("mermaid adapter: an empty or too long source is answered without the library", async () => {
  const fake = fakeLibrary();
  const renderer = new MermaidRenderer(fake.load);
  const empty = await renderer.draw({ source: " \n\t", theme: "light" });
  assert(!empty.ok);
  assertEquals(empty.problem.line, null);
  const long = await renderer.draw({ source: "x".repeat(MERMAID_TEXT_LIMIT + 1), theme: "light" });
  assert(!long.ok && long.problem.message.includes("50,000"), JSON.stringify(long));
  assertEquals(fake.loads(), 0);
});

Deno.test("hostile: a drawing that holds a script or an outside address is refused", async () => {
  const drawings = [
    SVG.replace("</svg>", "<script>alert(1)</script></svg>"),
    SVG.replace("</svg>", '<image href="https://evil.example/x.png"/></svg>'),
    SVG.replace("<text>", '<text onclick="alert(1)">'),
  ];
  for (const drawing of drawings) {
    const renderer = new MermaidRenderer(fakeLibrary(() => drawing).load);
    const outcome = await renderer.draw({ source: "flowchart LR", theme: "light" });
    assert(!outcome.ok);
    assertEquals(outcome.problem.message, UNSAFE_DRAWING);
  }
  // A drawing with no size is refused too, never shown at a guess.
  const sizeless = new MermaidRenderer(fakeLibrary(() => "<svg><text>a</text></svg>").load);
  const outcome = await sizeless.draw({ source: "flowchart LR", theme: "light" });
  assert(!outcome.ok && outcome.problem.message.includes("no size"));
});

Deno.test("hostile: any source reaches the library as text and never throws", async () => {
  const fake = fakeLibrary((source) => Promise.reject(new Error(`bad: ${source.slice(0, 40)}`)));
  const renderer = new MermaidRenderer(fake.load);
  for (const edge of TEXT_EDGES) {
    const outcome = await renderer.draw({ source: edge, theme: "light" });
    assert(!outcome.ok, edge.slice(0, 20));
    assert(outcome.problem.message.length <= 500);
  }
});

Deno.test("mermaid adapter: a library that cannot load is an IOError, and is tried again", async () => {
  let tries = 0;
  const fake = fakeLibrary();
  const renderer = new MermaidRenderer(() => {
    tries += 1;
    return tries === 1 ? Promise.reject(new TypeError("offline")) : fake.load();
  });
  const error = await assertRejects(
    () => renderer.draw({ source: "pie", theme: "light" }),
    IOError,
    "could not be loaded",
  );
  assert(error instanceof IOError && error.cause instanceof TypeError);
  assert((await renderer.draw({ source: "pie", theme: "light" })).ok);
  assertEquals(tries, 2);
});
