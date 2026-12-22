/**
 * @module
 * The Mermaid diagram's view (#1263, #1412, ADR-0334): its add tool on the rail and its source
 * edited where it sits; its card shows the drawing only as an `img` from the page's own `blob:` address,
 * names its type while the drawing is made, and says Mermaid's words with the line for a source
 * that cannot be drawn, in both themes, or its last good drawing with a note of what is wrong now
 * (#1412); its right-click rows edit it and open the export dialog in SVG, PNG and the source;
 * its editor's edge is the block's bounds at every size, as its card's is (#1540). Hostile:
 * script-shaped source and problem words stay text, a drawing address that is not the page's own
 * is never shown, prototype words as source, an editor for a diagram with no size.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock, ScenePicture } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import type { EditRequest } from "@notorious/app/plugin";
import { MermaidCard } from "../src/diagramCard.tsx";
import { MermaidEditor } from "../src/diagramEditor.tsx";
import { MERMAID_RAIL_PLACE, MERMAID_ROWS, MERMAID_VIEW } from "../src/diagramView.ts";
import { MERMAID } from "../model.ts";
import { fakeEditLink, fakeEditSession } from "./fakeEditing.ts";

/**
 * A flowchart showing `picture`, with `fields` over it.
 */
function diagram(picture?: ScenePicture, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "d1",
    kind: "mermaid",
    x: 0,
    y: 0,
    w: 480,
    h: 320,
    title: "",
    text: "flowchart LR\n  a --> b",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(picture === undefined ? {} : { picture }),
    ...fields,
  };
}

/**
 * The card's markup in `theme`.
 */
function card(block: SceneBlock, theme: "light" | "dark" = "light"): string {
  return renderToStaticMarkup(
    <div data-theme={theme}>
      <MermaidCard block={block} results={[]} />
    </div>,
  );
}

Deno.test("mermaid view: added from the rail, edited where it sits, its rows edit and export", () => {
  assert(MERMAID_VIEW.definition === MERMAID, "the model part's definition, not a copy");
  assertEquals(MERMAID_VIEW.opens, null);
  const tool = MERMAID_VIEW.tool;
  assertEquals(
    [tool?.label, tool?.key, tool?.railPlace, tool?.icon],
    ["Mermaid diagram", "Shift+M", MERMAID_RAIL_PLACE, "workflow"],
  );
  const editing = MERMAID_VIEW.editing;
  const atEnd: EditRequest = { field: "text", entry: "end" };
  assertEquals(editing?.fields, ["text"]);
  assertEquals(editing?.onEnter, atEnd);
  // A double click anywhere opens the source at its end; a key typed never replaces it, and a
  // new diagram opens its source (its interaction row, ADR-0417).
  assertEquals(editing?.onPointer({ x: 3, y: 4 }), atEnd);
  const row = MERMAID_VIEW.definition.interaction;
  assertEquals([row.typing, row.activation, row.onCreate], ["none", "source", "edit"]);
  // The new diagram's editor is drawn at three quarters into its bounds, its source with it.
  assertEquals(editing?.textSize(diagram()), 13 * 0.75);
  assertEquals(editing?.textSize(diagram(undefined, { w: 1_280, h: 800 })), 13);
  const rows = MERMAID_VIEW.mount({
    kind: "mermaid",
    blocks: () => [diagram()],
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: () => undefined,
    say: () => {},
  }).menuRows();
  assertEquals(rows.slice(1), MERMAID_ROWS);
  assertEquals(rows.map((row) => [row.label, row.does]), [
    ["Edit", { edit: atEnd }],
    ["Copy source", { command: "app.mermaid.copy_source", input: {} }],
    ["Export as SVG", { command: "app.export.open", input: { format: "svg" } }],
    ["Export as PNG", { command: "app.export.open", input: { format: "png" } }],
    ["Export Mermaid source", { command: "app.export.open", input: { format: "mmd" } }],
  ]);
});

/**
 * The width and height in pixels of the first element in `html` marked with `attribute`.
 */
function drawnSize(html: string, attribute: string): readonly [number, number] {
  const element = html.match(new RegExp(`<div[^>]*${attribute}[^>]*>`))?.[0] ?? "";
  const pixels = (name: string) =>
    Number(element.match(new RegExp(`[;"]${name}:([0-9.]+)px`))?.[1] ?? Number.NaN);
  return [pixels("width"), pixels("height")];
}

/**
 * The editor's markup for `block`, drawn as the board draws it while the diagram is edited.
 */
function editor(block: SceneBlock, theme: "light" | "dark" = "light"): string {
  return renderToStaticMarkup(
    <div data-theme={theme}>
      <MermaidEditor
        block={block}
        results={[]}
        session={fakeEditSession({ kind: "mermaid", target: { item: "block", id: block.id } })}
        link={fakeEditLink()}
      />
    </div>,
  );
}

Deno.test("mermaid editor: its edge is the block's bounds, in view and edit mode (#1540)", () => {
  const sizes = [[480, 320], [40, 40], [640, 400], [1_280, 800], [4_000, 40], [300, 900]];
  for (const theme of ["light", "dark"] as const) {
    for (const [w = 0, h = 0] of sizes) {
      const block = diagram(undefined, { w, h });
      // The board's selection outline is the block's bounds: both modes draw exactly them.
      assertEquals(drawnSize(card(block, theme), "data-mermaid-card"), [w, h], `card ${w}x${h}`);
      assertEquals(drawnSize(editor(block, theme), "data-mermaid-editor"), [w, h], `${w}x${h}`);
    }
  }
  // A small diagram's panes are laid out larger and scaled down into it, never spilling out.
  const html = editor(diagram());
  assertStringIncludes(html, 'data-mermaid-scale="0.75"');
  assertStringIncludes(html, "transform:scale(0.75)");
  assertStringIncludes(html, 'data-mermaid-pane="source"');
  assertFalse(editor(diagram(undefined, { w: 1_280, h: 800 })).includes("transform:scale"));
});

Deno.test("hostile: an editor for a diagram with no size takes the least room, unscaled", () => {
  for (const side of [Number.NaN, 0, -40, Number.POSITIVE_INFINITY]) {
    const html = editor(diagram(undefined, { w: side, h: side }));
    assertEquals(drawnSize(html, "data-mermaid-editor"), [640, 400], String(side));
    assertFalse(html.includes("transform:scale"), String(side));
  }
});

Deno.test("mermaid view: the card shows the drawing as a picture, fitted, in both themes", () => {
  const ready: ScenePicture = { state: "ready", bitmap: null, url: "blob:diagram", color: null };
  for (const theme of ["light", "dark"] as const) {
    const html = card(diagram(ready), theme);
    assertStringIncludes(html, '<img src="blob:diagram"');
    assertStringIncludes(html, "object-fit:contain");
    assertStringIncludes(html, 'data-mermaid-card="ready"');
    assertStringIncludes(html, 'aria-label="Flowchart, a Mermaid diagram"');
    assertFalse(html.includes("a --&gt; b"), "the source is never shown as text");
  }
});

Deno.test("mermaid view: while drawn it names its type, and a problem says its line", () => {
  const drawing = card(diagram());
  assertStringIncludes(drawing, "Flowchart: drawing");
  // The first draw is the kit's skeleton in the card's own box, no words and no spinner (#1904).
  assertStringIncludes(drawing, 'data-skeleton="nodes"');
  assertStringIncludes(drawing, 'aria-busy="true"');
  assertFalse(drawing.includes("<p"), "no words on the card while it is first drawn");
  const failed: ScenePicture = {
    state: "failed",
    bitmap: null,
    url: null,
    color: null,
    problem: { message: "Parse error on line 2:", line: 2 },
  };
  const html = card(diagram(failed), "dark");
  assertStringIncludes(html, "Flowchart: can&#x27;t be drawn");
  assertStringIncludes(html, "Line 2: Parse error on line 2:");
  const lineless: ScenePicture = { ...failed, problem: { message: "No diagram", line: null } };
  assertStringIncludes(card(diagram(lineless)), "No diagram");
  assertFalse(card(diagram(lineless)).includes("Line "));
});

Deno.test("mermaid view: a source that cannot be drawn now keeps its last good drawing, noted", () => {
  const stale: ScenePicture = {
    state: "ready",
    bitmap: null,
    url: "blob:last-good",
    color: null,
    problem: { message: "Expecting 'NODE'", line: 3, column: 9 },
  };
  for (const theme of ["light", "dark"] as const) {
    const html = card(diagram(stale), theme);
    assertStringIncludes(html, '<img src="blob:last-good"');
    assertStringIncludes(html, 'data-mermaid-card="stale"');
    assertStringIncludes(html, "data-mermaid-stale-note");
    assertStringIncludes(html, "Line 3, column 9: Expecting &#x27;NODE&#x27;");
    // Said to assistive technology with the diagram's own name.
    assertStringIncludes(html, 'aria-label="Flowchart, a Mermaid diagram. Its source can&#x27;t');
  }
  const failed: ScenePicture = { ...stale, state: "failed", url: null };
  assertStringIncludes(card(diagram(failed)), "Line 3, column 9: Expecting");
});

Deno.test("hostile: script-shaped source and words stay text, prototype words are only words", () => {
  const failed: ScenePicture = {
    state: "failed",
    bitmap: null,
    url: null,
    color: null,
    problem: { message: "<img src=x onerror=alert(1)>", line: null },
  };
  const html = card(diagram(failed, { text: "<script>alert(1)</script>" }));
  assertFalse(html.includes("<script>") || html.includes("<img src=x"));
  assertStringIncludes(html, "&lt;img src=x onerror=alert(1)&gt;");
  // A ready look with no address shows no picture rather than an empty one.
  const addressless: ScenePicture = { state: "ready", bitmap: null, url: null, color: null };
  assertFalse(card(diagram(addressless)).includes("<img"));
  for (const word of PROTOTYPE_WORDS) {
    assert(card(diagram(undefined, { text: word })).includes("Mermaid diagram"), word);
  }
});

Deno.test("mermaid view: a screen reader hears the title its source gives, then the type (#1904)", () => {
  const titled = diagram(undefined, {
    text: "---\ntitle: Checkout flow\n---\nflowchart LR\n  a --> b",
  });
  assertEquals(MERMAID_VIEW.accessibleName?.(titled), "Checkout flow");
  assertEquals(MERMAID_VIEW.accessibleSummary?.(titled), "Flowchart, 2 nodes");
  // Untitled: the type is the name, and the summary does not repeat it, only the count.
  assertEquals(MERMAID_VIEW.accessibleName?.(diagram()), "Flowchart");
  assertEquals(MERMAID_VIEW.accessibleSummary?.(diagram()), "2 nodes");
  assertEquals(
    MERMAID_VIEW.accessibleSummary?.(diagram(undefined, { text: "flowchart LR\n  solo" })),
    "1 node",
  );
  // A type with no cheap count is heard by its type alone, or by its name alone.
  const sequence = { text: "%% title: Login\nsequenceDiagram\n  a ->> b: hi" };
  assertEquals(MERMAID_VIEW.accessibleSummary?.(diagram(undefined, sequence)), "Sequence diagram");
  assertEquals(MERMAID_VIEW.accessibleSummary?.(diagram(undefined, { text: "pie" })), "");
  for (const word of PROTOTYPE_WORDS) {
    const named = diagram(undefined, { text: `%% title: ${word}\npie` });
    assertEquals(MERMAID_VIEW.accessibleName?.(named), word);
  }
});
