/**
 * @module
 * The Mermaid diagram's bar and menu (#1905): Edit source and Export in slot 1, then Fold, Align,
 * Group and Lock; every control runs one registered command or opens the source; Copy source writes
 * the selected diagrams' source as plain text; a folded diagram is its summary strip and draws no
 * picture. Hostile: a selection with no diagram, a clipboard that refuses, script-shaped source
 * and prototype words as source, a source of a million characters.
 */
import { type BoardMessage, messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { BoardPartHost, SelectionView } from "@notorious/app/plugin";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import { composePage } from "@notorious/app/page";
import { DIAGRAMS_PAGE } from "../module.ts";
import { MermaidCard } from "../src/diagramCard.tsx";
import { EDIT_SOURCE_SECTION, EXPORT_SECTION, SOURCE_AT_END } from "../src/diagramBar.ts";
import { DiagramsBoardPart } from "../src/diagramsBoardPart.ts";
import { diagramCaption, diagramPicture } from "../src/diagramDrawing.ts";
import { MERMAID_VIEW } from "../src/diagramView.ts";
import { COPY_SOURCE, DIAGRAMS_COMMANDS } from "../src/diagramsCommands.ts";

// The page composed with the plugin joins the diagram's definition into the model, as the app does.
composePage([DIAGRAMS_PAGE]);

/**
 * A flowchart with `fields` over it.
 */
function diagram(fields: Partial<SceneBlock> = {}): SceneBlock {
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
    ...fields,
  };
}

/**
 * The selection of `blocks`, as the bar reads it.
 */
function selection(...blocks: SceneBlock[]): SelectionView {
  return { blocks };
}

Deno.test("mermaid bar: Edit source and Export first, then Fold, Align, Group and Lock", () => {
  assertEquals(MERMAID_VIEW.toolbar.map((section) => section.id), [
    "edit-source",
    "mermaid-export",
    "collapse",
    "layout.align",
    "group",
    "lock",
    "unlock",
  ]);
  const orders = MERMAID_VIEW.toolbar.map((section) => section.order);
  assertEquals(orders, [...orders].sort((one, other) => one - other), "in the bar's order");
  const [edit] = EDIT_SOURCE_SECTION.controls;
  assertEquals([edit?.label, edit?.shortcut, edit?.action], [
    "Edit source",
    "Enter",
    { edit: SOURCE_AT_END },
  ]);
});

Deno.test("mermaid bar: Export is a menu of the three exports, each opening the dialog in its format", () => {
  const [exports] = EXPORT_SECTION.controls;
  assertEquals([exports?.label, exports?.kind], ["Export", "menu"]);
  const action = exports?.action;
  assert(action !== undefined && "choices" in action, "a menu of choices");
  const picked = selection(diagram());
  assertEquals(
    action.choices.map((choice) => [choice.label, choice.command, choice.inputs(picked)]),
    [
      ["Export as SVG", "app.export.open", [{ format: "svg" }]],
      ["Export as PNG", "app.export.open", [{ format: "png" }]],
      ["Export Mermaid source", "app.export.open", [{ format: "mmd" }]],
    ],
  );
});

Deno.test("mermaid menu: Edit, Copy source, then the three exports", () => {
  const rows = MERMAID_VIEW.mount({
    kind: "mermaid",
    blocks: () => [diagram()],
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: () => undefined,
    say: () => {},
  }).menuRows();
  assertEquals(rows.map((row) => row.label), [
    "Edit",
    "Copy source",
    "Export as SVG",
    "Export as PNG",
    "Export Mermaid source",
  ]);
  assertEquals(rows[1]?.does, { command: "app.mermaid.copy_source", input: {} });
  assertEquals(MERMAID_VIEW.definition.fields.collapsible, true, "it folds");
});

Deno.test("mermaid commands: Copy source is a view command on the person's screen", () => {
  assertEquals(COPY_SOURCE.kind, "view");
  assertEquals(COPY_SOURCE.effect, "read");
  assert(DIAGRAMS_COMMANDS.commands.includes(COPY_SOURCE));
});

Deno.test("mermaid fold: a folded diagram is its strip naming the type, with no picture", async () => {
  const folded = diagram({ collapsed: true });
  const html = renderToStaticMarkup(<MermaidCard block={folded} results={[]} />);
  assert(html.includes('data-mermaid-card="folded"'), html);
  assert(html.includes("Flowchart"), html);
  assertFalse(html.includes("<img"), "no drawing in the strip");
  assert(html.includes("var(--control-lg)"), "its height is the kit's token");
  assertEquals(diagramCaption(folded), "Flowchart");
  // The canvas draws no picture for it either, even with a drawing ready.
  const bitmap = await createImageBitmap(new ImageData(4, 1));
  const picture = { state: "ready" as const, bitmap, url: "blob:x", color: null };
  assertEquals(diagramPicture(diagram({ collapsed: true, picture }), 40), null);
  assert(diagramPicture(diagram({ picture }), 320) !== null, "an open one draws it");
  bitmap.close();
});

/**
 * A board host holding `blocks`, with `selected` selected, whose status line is recorded.
 */
function host(blocks: SceneBlock[], selected: string[]) {
  const said: string[] = [];
  const host: BoardPartHost = {
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: "Ana" }),
    board: () => "01JB8Q00000000000000000BRD",
    blocks: () => blocks,
    selection: () => selected,
    say: (message: BoardMessage) => void said.push(messageText(message)),
    call: () => new Promise<never>(() => {}),
    scene: () => null,
    run: () => Promise.resolve(true),
    camera: () => null,
    viewport: () => ({ width: 0, height: 0 }),
    glide: () => {},
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
    blockText: (id: string) => {
      const found = blocks.find((block) => block.id === id);
      return found === undefined ? undefined : { title: found.title, text: found.text };
    },
  };
  const part = new DiagramsBoardPart(host);
  return { part, said };
}

/**
 * Runs `run` with a clipboard that keeps what it is given, or refuses when `refuse` is set.
 */
async function withClipboard(refuse: boolean, run: (written: string[]) => Promise<void>) {
  const written: string[] = [];
  const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) =>
        refuse
          ? Promise.reject(new DOMException("not allowed", "NotAllowedError"))
          : Promise.resolve(void written.push(text)),
    },
  });
  try {
    await run(written);
  } finally {
    if (before === undefined) Reflect.deleteProperty(navigator, "clipboard");
    else Object.defineProperty(navigator, "clipboard", before);
  }
}

Deno.test("mermaid copy source: the selected diagrams' source, as stored, a blank line apart", async () => {
  const one = diagram({ id: "d1" });
  const two = diagram({ id: "d2", text: "sequenceDiagram\n  A->>B: hi" });
  const note = diagram({ id: "n1", kind: "note", text: "not a diagram" });
  await withClipboard(false, async (written) => {
    const { part, said } = host([one, two, note], ["d1", "n1", "d2"]);
    assertEquals(await part.copySource(), true);
    assertEquals(written, [`${one.text}\n\n${two.text}`]);
    assertEquals(said, ["Copied the source"]);
    assertEquals(await part.copySource("d2"), true);
    assertEquals(written.at(-1), two.text);
  });
});

Deno.test("hostile: no diagram selected, a refusing clipboard and a blank source copy nothing and say so", async () => {
  await withClipboard(false, async (written) => {
    const blank = diagram({ id: "d3", text: "  \n " });
    const blocks = [diagram(), blank, diagram({ id: "n1", kind: "note" })];
    const { part, said } = host(blocks, ["n1", "d3", "gone"]);
    assertEquals(await part.copySource(), false);
    assertEquals(await part.copySource("n1"), false);
    assertEquals(written, []);
    const none = "Select a diagram with a source to copy";
    assertEquals(said, [none, none]);
  });
  await withClipboard(true, async (written) => {
    const { part, said } = host([diagram()], ["d1"]);
    assertEquals(await part.copySource(), false);
    assertEquals([written, said], [[], ["The clipboard did not take the source"]]);
  });
});

Deno.test("hostile: script-shaped, prototype and huge source is copied as plain text, never read", async () => {
  const script = "flowchart LR\n  a[<script>alert(1)</script>] --> b";
  const huge = `flowchart LR\n${"a".repeat(1_000_000)}`;
  await withClipboard(false, async (written) => {
    for (const text of [script, huge, ...PROTOTYPE_WORDS]) {
      const { part } = host([diagram({ text })], ["d1"]);
      assertEquals(await part.copySource(), text.trim() !== "", text.slice(0, 20));
    }
    assertEquals(written[0], script);
    assertEquals(written[1]?.length, huge.length);
  });
});
