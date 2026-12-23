/**
 * @module
 * The Export dialog's one free set of options (#1735, design specification 4.20.2): Format as one
 * control with the picture's file type under it, Area, Scale or a width, Background and the size
 * the picture will have. An option that cannot apply says why; none names a plan.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { CanceledError, NotFoundError } from "@notorious/validation/errors";
import type { BoardExportFormat } from "@notorious/protocol";
import {
  choiceOfFormat,
  effectiveArea,
  ExportDialog,
  type ExportDialogProps,
  listedKinds,
  lookOf,
  pictureInput,
} from "../src/exportDialog.tsx";
import { OpenSelect, opensList } from "../src/openSelect.tsx";
import { isCanceled } from "../src/exportRun.tsx";
import { BridgeError } from "../src/bridge.ts";
import { areaChoices, frameLabels, showsArea } from "../src/exportFields.tsx";
import { formatsFit } from "../src/exportFormat.tsx";
import { SaveChooserContext } from "../src/folderField.tsx";

/**
 * The dialog drawn with `props` over the common ones, as markup.
 */
function drawn(props: Partial<ExportDialogProps> = {}): string {
  return renderToStaticMarkup(
    <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
      <ExportDialog
        name="Trip budget"
        folder="D:\\Exports"
        oneFile
        picture={{ selected: 0 }}
        initialFormat="png"
        onExport={() => Promise.resolve({ folder: "D:\\Exports", written: [] })}
        onDone={() => {}}
        onClose={() => {}}
        {...props}
      />
    </SaveChooserContext.Provider>,
  );
}

/**
 * The opening tag of the button named `words`, or an empty string.
 */
function tagOf(markup: string, words: string): string {
  const at = markup.indexOf(`title="${words}"`);
  if (at < 0) return "";
  const start = markup.lastIndexOf("<button", at);
  return markup.slice(start, markup.indexOf(">", start));
}

/**
 * Whether the markup holds a button named `words` that cannot be used now: it says
 * `aria-disabled`, and it is never natively disabled, so it stays in the keyboard order (#2962).
 */
function disabledItem(markup: string, words: string): boolean {
  const tag = tagOf(markup, words);
  return tag.includes('aria-disabled="true"') && !/\sdisabled(?:=|\s|$)/.test(tag);
}

Deno.test("the Format control lists the formats and the file type under Picture, with no plan in sight", () => {
  const markup = drawn();
  for (const words of ["Picture", "PDF", "Markdown", "CSV", "JSON Canvas", "PNG", "JPG", "SVG"]) {
    assertStringIncludes(markup, `title="${words}"`);
  }
  assertFalse(/upgrade|paid plan|Pro plan|Business/i.test(markup));
  // The picture is a whole board's, at 2x, on the board's color; with nothing to choose between
  // there is no Area control, only the part the size line tells.
  assertFalse(markup.includes('title="Whole board"'));
  assertStringIncludes(markup, "Scale");
  assertStringIncludes(markup, "Background");
  assertStringIncludes(markup, "Trip budget.png");
});

Deno.test("a JPG says why Transparent cannot be chosen and holds it back; PNG and SVG keep it", () => {
  const jpg = drawn({ initialFormat: "jpg" });
  assertStringIncludes(jpg, "A JPG keeps no transparency");
  assert(disabledItem(jpg, "Transparent"));
  // The reason is also the item's tooltip, so a keyboard user reads it where they land.
  assertStringIncludes(jpg, 'aria-describedby="');
  assertStringIncludes(jpg, "nui-segmented-control__tip");
  assertStringIncludes(jpg, "Trip budget.jpg");
  for (const format of ["png", "boardsvg"] as const) {
    const markup = drawn({ initialFormat: format });
    assertFalse(markup.includes("keeps no transparency"), format);
    assertFalse(disabledItem(markup, "Transparent"), format);
  }
});

Deno.test("an SVG has no scale; a PNG or a JPG has a width, a PDF has none", () => {
  const svg = drawn({ initialFormat: "boardsvg" });
  assertFalse(svg.includes('title="4x"'));
  assertStringIncludes(svg, "Trip budget.svg");
  for (const format of ["png", "jpg"] as const) {
    const markup = drawn({ initialFormat: format });
    assertStringIncludes(markup, 'title="3x"');
    assertStringIncludes(markup, 'title="Width"');
  }
  const pdf = drawn({ initialFormat: "pdf" });
  assertStringIncludes(pdf, 'title="4x"');
  assertFalse(pdf.includes('title="Width"'));
});

Deno.test("the area offers the selection, a frame and a drawn area only where there is something to choose", () => {
  const none = drawn();
  assertFalse(none.includes('title="Selection"') || none.includes('title="A frame"'));
  assertFalse(none.includes('title="Draw an area"'));
  const all = drawn({
    picture: {
      selected: 3,
      frames: [{ id: "f1", name: "Plan", depth: 0 }],
      draw: () => Promise.resolve(null),
    },
  });
  for (const words of ["Whole board", "Selection", "A frame"]) {
    assertStringIncludes(all, `title="${words}"`);
  }
  // Drawing an area is a button of its own, never a segment the arrow keys step onto.
  assertStringIncludes(all, ">Draw an area<");
  assertFalse(all.includes(`title="Draw an area"`));
  // The diagrams are of the board or the selection, not of a frame or a drawn area.
  const diagrams = drawn({
    initialFormat: "svg",
    diagrams: 2,
    picture: {
      selected: 1,
      frames: [{ id: "f1", name: "Plan" }],
      draw: () => Promise.resolve(null),
    },
  });
  assertStringIncludes(diagrams, 'title="Selection"');
  assertFalse(diagrams.includes('title="A frame"') || diagrams.includes(">Draw an area<"));
});

Deno.test("a board in the vault's list has no picture or PDF, and a vault backup is offered only where asked", () => {
  const listed = drawn({ picture: undefined, initialFormat: "canvas" });
  assertFalse(listed.includes('title="Picture"') || listed.includes('title="PDF"'));
  const props = (more: Partial<ExportDialogProps>): ExportDialogProps => ({
    name: "Trip",
    folder: "D:\\",
    picture: { selected: 0 },
    onExport: () => Promise.resolve({ folder: "D:\\", written: [] }),
    onDone: () => {},
    onClose: () => {},
    ...more,
  });
  assertFalse(listedKinds(props({ picture: undefined })).includes("vault"));
  assert(listedKinds(props({ vaultBackup: true })).includes("vault"));
  assertFalse(listedKinds(props({ diagrams: 0 })).includes("diagrams"));
  assert(listedKinds(props({ diagrams: 2 })).includes("diagrams"));
});

Deno.test("seven formats are a list to choose from, since a segment cut short is not a name", () => {
  // Five fit as segments with their names whole; six or seven are drawn as a list.
  const five = drawn({});
  assertStringIncludes(five, 'role="radiogroup"');
  assertStringIncludes(five, 'title="JSON Canvas"');
  const seven = drawn({ vaultBackup: true, diagrams: 2 });
  assertFalse(seven.includes('title="JSON Canvas"'), "no segment of a name that would be cut");
  assertStringIncludes(seven, 'aria-label="Format"');
  assertStringIncludes(seven, "Picture");
});

Deno.test("the size the picture will have is told before anything is painted", () => {
  const sized = drawn({
    picture: { selected: 0, bounds: () => ({ x: 0, y: 0, w: 1_104, h: 564 }) },
  });
  assertStringIncludes(sized, "About 2,208 by 1,128 pixels");
  const scaled = drawn({
    picture: { selected: 0, bounds: () => ({ x: 0, y: 0, w: 20_000, h: 10_000 }) },
  });
  assertStringIncludes(scaled, "scaled to fit 8,192");
  const vector = drawn({
    initialFormat: "boardsvg",
    picture: { selected: 0, bounds: () => ({ x: 0, y: 0, w: 640, h: 480 }) },
  });
  assertStringIncludes(vector, "A vector picture, 640 by 480 pixels at 100%");
  assertStringIncludes(
    drawn({
      initialFormat: "pdf",
      picture: {
        selected: 0,
        frames: [{ id: "a", name: "A", depth: 0 }, { id: "b", name: "B", depth: 0 }, {
          id: "c",
          name: "C",
          depth: 1,
        }],
      },
    }),
    "2 pages",
  );
  // A part with no blocks says nothing rather than a size of nothing.
  assertFalse(drawn({ picture: { selected: 0, bounds: () => null } }).includes("About"));
});

Deno.test("the choices a format asked for when the dialog opens", () => {
  const formats: [BoardExportFormat, string, string][] = [
    ["png", "picture", "png"],
    ["jpg", "picture", "jpg"],
    ["boardsvg", "picture", "svg"],
    ["pdf", "pdf", "png"],
    ["svg", "diagrams", "png"],
    ["mmd", "diagrams", "png"],
    ["canvas", "canvas", "png"],
    ["markdown", "markdown", "png"],
    ["csv", "csv", "png"],
  ];
  for (const [format, kind, picture] of formats) {
    const choice = choiceOfFormat(format);
    assertEquals([choice.kind, choice.picture], [kind, picture], format);
  }
  assertEquals(choiceOfFormat("mmd").diagram, "mmd");
});

Deno.test("the look the choices make: a width takes the scale's place, a JPG is never transparent, and some formats have none", () => {
  const base = {
    kind: "picture",
    picture: "png",
    diagram: "svg",
    area: "board",
    frame: null,
    drawn: null,
    scale: 4,
    widthText: "",
    theme: "dark",
    background: "transparent",
    comments: false,
    keepColors: false,
  } as const;
  assertEquals(lookOf(base), { scale: 4, theme: "dark", background: "transparent" });
  assertEquals(lookOf({ ...base, scale: "width", widthText: "1920" })?.width, 1_920);
  // A width that is not one yet leaves the scale (the dialog holds Export back and says why).
  assertEquals(lookOf({ ...base, scale: "width", widthText: "9999" })?.width, undefined);
  assertEquals(lookOf({ ...base, picture: "jpg" })?.background, "board");
  assertEquals(lookOf({ ...base, kind: "markdown" }), null);
  assertEquals(lookOf({ ...base, kind: "diagrams", diagram: "mmd" }), null);
  assertEquals(pictureInput({ scale: 2, width: 800, theme: "screen", background: "board" }), {
    width: 800,
  });
});

Deno.test("a cancel is told from a failure by its code, never by its words", () => {
  assert(isCanceled(new CanceledError({ message: "anything at all" })));
  assertFalse(isCanceled(new NotFoundError({ message: "It was canceled" })));
  assertFalse(isCanceled(new Error("operation.canceled")));
  for (const value of [null, undefined, "operation.canceled", { code: "operation.canceled" }]) {
    assertFalse(isCanceled(value));
  }
});

Deno.test("closing the system's folder dialog is a cancel, and no other refusal is (#4004)", () => {
  assert(isCanceled(new BridgeError("Choose the folder in the dialog to use it", "not_chosen")));
  assert(isCanceled(new BridgeError("canceled", "canceled")));
  for (
    const problem of ["no_space", "invalid", "Not_Chosen", "not_chosen ", "__proto__", undefined]
  ) {
    assertFalse(isCanceled(new BridgeError("refused", problem)), String(problem));
  }
});

Deno.test("an area the format does not offer is never the one exported", () => {
  const frames = { selected: 2, frames: [{ id: "f1", name: "Plan" }] };
  assertEquals(effectiveArea("oneFrame", "picture", frames), "oneFrame");
  // Picture, a frame chosen, then Diagrams: the control shows the whole board, and so is exported.
  assertEquals(effectiveArea("oneFrame", "diagrams", frames), "board");
  assertEquals(effectiveArea("drawn", "diagrams", frames), "board");
  assertEquals(effectiveArea("selection", "diagrams", frames), "selection");
  // A selection that is gone, a format with no area and a board with no window are the board.
  assertEquals(effectiveArea("selection", "picture", { selected: 0 }), "board");
  assertEquals(effectiveArea("oneFrame", "markdown", frames), "board");
  assertEquals(effectiveArea("oneFrame", "picture", undefined), "board");
});

Deno.test("frames are listed by names that tell them apart, nested ones set in", () => {
  assertEquals(frameLabels([{ name: "Plan" }, { name: "Notes" }], "Frame"), ["Plan", "Notes"]);
  assertEquals(frameLabels([{ name: "" }, { name: "" }, { name: "Plan" }], "Frame"), [
    "Frame 1",
    "Frame 2",
    "Plan",
  ]);
  // Two frames of one name are told apart by their place.
  assertEquals(frameLabels([{ name: "Day" }, { name: "Day" }], "Frame"), ["Day (1)", "Day (2)"]);
  assertEquals(frameLabels([{ name: "A" }, { name: "B", depth: 2 }], "Frame")[1], "\u2003\u2003B");
  assertEquals(frameLabels([], "Frame"), []);
});

Deno.test("a width chosen for a picture is kept for no other format", () => {
  const typed = {
    kind: "pdf",
    picture: "png",
    diagram: "svg",
    area: "board",
    frame: null,
    drawn: null,
    scale: "width",
    widthText: "1920",
    theme: "screen",
    background: "board",
    comments: false,
    keepColors: false,
  } as const;
  // A PDF, left on Width by a picture, paints at 2x and names no width.
  assertEquals(lookOf(typed), { scale: 2, theme: "screen", background: "board" });
  assertEquals(lookOf({ ...typed, kind: "picture" })?.width, 1_920);
  assertEquals(lookOf({ ...typed, kind: "diagrams" }), {
    scale: 2,
    theme: "screen",
    background: "board",
  });
});

Deno.test("the formats are a row only while their names fit, by their length in the language shown", () => {
  const english = ["Picture", "PDF", "Markdown", "CSV", "JSON Canvas"];
  assert(formatsFit(english), "five English names fit as segments");
  assertFalse(formatsFit([...english, "Diagrams", "Vault backup"]), "seven are a list");
  // Names a third longer, in another language, are a list although there are only five.
  assertFalse(formatsFit(english.map((name) => name + name.slice(0, Math.ceil(name.length / 3)))));
  // A name counts by its letters as a person sees them, not by their code units.
  assert(formatsFit(["📷", "PDF"]));
  assert(formatsFit([]));
});

Deno.test("Area is drawn only when there is something to choose, or an area can be drawn", () => {
  const none = { selected: 0, frames: 0, drawn: false };
  assertEquals(areaChoices("picture", none), 1);
  assertFalse(showsArea("picture", none, false));
  assert(showsArea("picture", none, true), "an area can be drawn");
  assert(showsArea("picture", { ...none, selected: 2 }, false));
  assert(showsArea("pdf", { ...none, frames: 3 }, false));
  // The diagrams are of the board or the selection: no frame, and no drawn area.
  assertEquals(areaChoices("diagrams", { selected: 1, frames: 4, drawn: true }), 2);
  assertFalse(showsArea("diagrams", none, true));
});

Deno.test("the Format list is a Select that can open: closed it is a combobox, and an arrow asks for the list", () => {
  const seven = drawn({ vaultBackup: true, diagrams: 2 });
  assertStringIncludes(seven, 'role="combobox"');
  assertStringIncludes(seven, 'aria-expanded="false"');
  assertFalse(seven.includes('role="listbox"'), "the list is drawn only while open");
  // The keys that ask for the list; any other key, and a prototype word, do not.
  for (const key of ["ArrowDown", "ArrowUp"]) assert(opensList(key), key);
  for (const key of ["Enter", " ", "a", "Escape", "__proto__", "constructor", ""]) {
    assertFalse(opensList(key), key);
  }
  const alone = renderToStaticMarkup(
    <OpenSelect label="Frame" options={[{ value: "a", label: "A" }]} />,
  );
  assertStringIncludes(alone, 'aria-expanded="false"');
  assertStringIncludes(alone, 'aria-label="Frame"');
});
