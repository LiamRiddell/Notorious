/**
 * @module
 * What the Export dialog's choices mean (exportOptions.ts, #1735, design specification 4.20.2):
 * which formats take an area, a scale, a width and a background, how a choice becomes the command's
 * format and file, the size a picture will have, and hostile widths and rectangles.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  commandFormat,
  EXPORT_KINDS,
  MAX_PICTURE_PIXELS,
  nameWithExtension,
  ofSelectionOnly,
  paintsBoard,
  pictureSize,
  readWidth,
  roomAround,
  singleFileExtension,
  takesArea,
  takesBackground,
  takesScale,
  takesWidth,
  transparencyRefusal,
  validArea,
  withExtension,
} from "../src/exportOptions.ts";

Deno.test("the Format control lists every format the spec names, each with its words, and no plan", () => {
  assertEquals(EXPORT_KINDS.map((entry) => entry.kind), [
    "picture",
    "pdf",
    "markdown",
    "csv",
    "canvas",
    "diagrams",
    "vault",
  ]);
  for (const entry of EXPORT_KINDS) {
    assert(
      entry.label.startsWith("exportDialog.") && entry.description.startsWith("exportDialog."),
    );
    assertFalse(/plan|paid|upgrade|pro\b/i.test(entry.label + entry.description));
  }
});

Deno.test("which formats take an area, a scale, a width and a background", () => {
  assert(takesArea("picture") && takesArea("pdf") && takesArea("diagrams"));
  assert(takesArea("markdown") && takesArea("csv"), "the text files take the selection (#2612)");
  assertFalse(takesArea("canvas") || takesArea("vault"));
  assert(ofSelectionOnly("markdown") && ofSelectionOnly("csv") && ofSelectionOnly("diagrams"));
  assertFalse(ofSelectionOnly("picture") || ofSelectionOnly("pdf") || ofSelectionOnly("vault"));
  assert(takesScale("picture", "png") && takesScale("picture", "jpg") && takesScale("pdf", "png"));
  assertFalse(takesScale("picture", "svg"), "an SVG has no scale");
  assert(takesWidth("picture") && !takesWidth("pdf"), "a PDF's pages follow their frames");
  assert(takesBackground("picture") && takesBackground("pdf") && !takesBackground("diagrams"));
  assert(paintsBoard("picture", "svg") && paintsBoard("pdf", "svg"));
  assert(paintsBoard("diagrams", "svg") && !paintsBoard("diagrams", "mmd"));
  assertFalse(paintsBoard("markdown", "svg"));
});

Deno.test("a JPEG says why it cannot be transparent; no other choice is refused", () => {
  assertEquals(transparencyRefusal("picture", "jpg"), "exportDialog.look.jpegNoTransparency");
  for (const picture of ["png", "svg"] as const) {
    assertEquals(transparencyRefusal("picture", picture), null);
  }
  assertEquals(transparencyRefusal("pdf", "jpg"), null);
});

Deno.test("a choice becomes the command's format, and the one file it writes", () => {
  assertEquals(commandFormat("picture", "png", "svg"), "png");
  assertEquals(commandFormat("picture", "jpg", "svg"), "jpg");
  assertEquals(commandFormat("picture", "svg", "mmd"), "boardsvg");
  assertEquals(commandFormat("diagrams", "png", "mmd"), "mmd");
  assertEquals(commandFormat("pdf", "png", "svg"), "pdf");
  assertEquals(commandFormat("canvas", "png", "svg"), "canvas");
  assertEquals(commandFormat("vault", "png", "svg"), null);
  assertEquals(singleFileExtension("picture", "svg", true), "svg");
  assertEquals(singleFileExtension("picture", "jpg", false), "jpg");
  assertEquals(singleFileExtension("pdf", "png", false), "pdf");
  assertEquals(singleFileExtension("canvas", "png", true), "canvas");
  assertEquals(singleFileExtension("canvas", "png", false), null);
  assertEquals(singleFileExtension("markdown", "png", true), null);
  assertEquals(singleFileExtension("diagrams", "png", true), null);
});

Deno.test("the size a picture will have: a scale or a width, never past 8,192 pixels a side", () => {
  const area = { x: 0, y: 0, w: 1_000, h: 600 };
  assertEquals(pictureSize(area, { scale: 2, width: null }), {
    width: 2_000,
    height: 1_200,
    scaledDown: false,
  });
  assertEquals(pictureSize(area, { scale: 2, width: 500 }), {
    width: 500,
    height: 300,
    scaledDown: false,
  });
  const big = pictureSize({ x: 0, y: 0, w: 10_000, h: 5_000 }, { scale: 4, width: null });
  assertEquals([big.width, big.height, big.scaledDown], [8_192, 4_096, true]);
});

Deno.test("hostile: a rectangle that is no size, or a width that is not a number, gives a picture of at least a pixel", () => {
  for (const width of [0, 1e-9, 1e9]) {
    const size = pictureSize({ x: 0, y: 0, w: 5, h: 5 }, { scale: 2, width });
    assert(size.width >= 1 && size.width <= MAX_PICTURE_PIXELS, String(width));
  }
  const flat = pictureSize({ x: 0, y: 0, w: 0, h: 0 }, { scale: 2, width: 100 });
  assert(flat.width >= 1 && flat.height >= 1);
  const huge = pictureSize({ x: 0, y: 0, w: 1e9, h: 1e9 }, { scale: 4, width: null });
  assertEquals([huge.width <= 8_192, huge.scaledDown], [true, true]);
});

Deno.test("roomAround: the blocks' rectangle with 16 units round it; places that are no numbers are left out", () => {
  assertEquals(roomAround([]), null);
  assertEquals(roomAround([{ x: 0, y: 0, w: 100, h: 50 }, { x: 200, y: 100, w: 10, h: 10 }]), {
    x: -16,
    y: -16,
    w: 242,
    h: 142,
  });
  assertEquals(roomAround([{ x: Number.NaN, y: 0, w: 1, h: 1 }]), null);
  // Blocks so far apart that the span overflows have no size to tell, never "NaN by NaN".
  assertEquals(
    roomAround([{ x: -1e308, y: 0, w: 1, h: 1 }, { x: 1e308, y: 0, w: 1, h: 1 }]),
    null,
  );
  assertEquals(roomAround([{ x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 1 }]), null);
});

Deno.test("hostile: a typed width is a whole number of pixels from 1 to 8,192, and nothing else", () => {
  assertEquals([readWidth("1"), readWidth(" 640 "), readWidth("8192")], [1, 640, 8_192]);
  for (
    const text of [
      "",
      "0",
      "-5",
      "1.5",
      "8193",
      "99999",
      "100000",
      "1e3",
      "0x10",
      "12px",
      "٣٠٠",
      "NaN",
      "Infinity",
      "<script>",
      "1 2",
      "__proto__",
    ]
  ) {
    assertEquals(readWidth(text), null, text);
  }
});

Deno.test("a drawn rectangle is one an export may be of: finite, each side from 1 to a million", () => {
  assert(validArea({ x: -5, y: 1e9, w: 1, h: 1e6 }));
  for (
    const area of [
      { x: 0, y: 0, w: 0, h: 10 },
      { x: 0, y: 0, w: 10, h: 0.5 },
      { x: 0, y: 0, w: 1e6 + 1, h: 10 },
      { x: Number.NaN, y: 0, w: 10, h: 10 },
      { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 10 },
      { x: 0, y: 0, w: -10, h: 10 },
    ]
  ) {
    assertFalse(validArea(area), JSON.stringify(area));
  }
});

Deno.test("choosing another file type keeps the folder and the name a person typed", () => {
  assertEquals(withExtension("D:\\Out\\Trip.png", "jpg"), "D:\\Out\\Trip.jpg");
  assertEquals(withExtension("D:\\Out\\Trip.PDF", "svg"), "D:\\Out\\Trip.svg");
  assertEquals(withExtension("D:\\Out\\Trip", "canvas"), "D:\\Out\\Trip.canvas");
  assertEquals(withExtension("D:\\Out\\v1.2.png", "pdf"), "D:\\Out\\v1.2.pdf");
  // Only the five extensions the dialog writes are swapped; any other stays part of the name.
  assertEquals(withExtension("D:\\Out\\Notes.txt", "png"), "D:\\Out\\Notes.txt.png");
  assertEquals(withExtension("", "png"), "");
});

Deno.test("nameWithExtension: another ending the dialog writes is replaced, any other dot stays (#4116)", () => {
  // The report: PNG was chosen, `Checkout service.svg` was typed, then SVG was chosen.
  assertEquals(nameWithExtension("Checkout service.svg", "png"), "Checkout service.png");
  assertEquals(nameWithExtension("Checkout service.svg", "svg"), "Checkout service.svg");
  for (const ending of ["canvas", "png", "jpg", "svg", "pdf"]) {
    assertEquals(
      nameWithExtension("Plan.pdf", ending),
      ending === "pdf" ? "Plan.pdf" : `Plan.${ending}`,
    );
  }
  // Dots that are not one of the five endings are part of the name.
  assertEquals(nameWithExtension("v1.2 plan", "png"), "v1.2 plan.png");
  assertEquals(nameWithExtension("Notes.txt", "svg"), "Notes.txt.svg");
  assertEquals(nameWithExtension("My.png.notes", "jpg"), "My.png.notes.jpg");
  assertEquals(nameWithExtension("Trip", "pdf"), "Trip.pdf");
});

Deno.test("nameWithExtension: a name with two endings loses both, capitals are kept only when they already fit", () => {
  assertEquals(nameWithExtension("Checkout service.svg.png", "svg"), "Checkout service.svg");
  assertEquals(nameWithExtension("Checkout service.svg.png", "png"), "Checkout service.svg.png");
  assertEquals(nameWithExtension("Trip.png.svg", "png"), "Trip.png");
  assertEquals(nameWithExtension("Trip.PNG.Svg.jpg", "pdf"), "Trip.pdf");
  assertEquals(nameWithExtension("Trip.PNG", "png"), "Trip.PNG");
  assertEquals(nameWithExtension("Trip.SVG", "png"), "Trip.png");
  assertEquals(nameWithExtension("Trip.Canvas", "canvas"), "Trip.Canvas");
});

Deno.test("nameWithExtension: a name that is only an ending takes the board's name, an empty one stays empty", () => {
  assertEquals(nameWithExtension(".svg", "png", "Trip budget"), "Trip budget.png");
  assertEquals(nameWithExtension(".png", "png", "Trip budget"), "Trip budget.png");
  assertEquals(nameWithExtension(".SVG.png", "jpg", "Trip budget"), "Trip budget.jpg");
  assertEquals(nameWithExtension(".svg", "png"), "Untitled.png");
  assertEquals(nameWithExtension("", "png", "Trip budget"), "");
  assertEquals(nameWithExtension("   ", "png", "Trip budget"), "");
  // Dots and spaces at the end are not kept, so a name never ends in a dot before its extension.
  assertEquals(nameWithExtension("Trip.", "png"), "Trip.png");
  assertEquals(nameWithExtension("Trip.svg. ", "png"), "Trip.png");
  assertEquals(nameWithExtension("...", "png", "Trip budget"), "Trip budget.png");
  assertEquals(nameWithExtension("Trip .svg", "png"), "Trip.png");
});

Deno.test("nameWithExtension: hostile names give a name, never a crash or a slow match", () => {
  const long = "a".repeat(100_000);
  assertEquals(nameWithExtension(`${long}.svg`, "png"), `${long}.png`);
  const endings = ".png".repeat(50_000);
  assertEquals(nameWithExtension(`Trip${endings}`, "svg"), "Trip.svg");
  assertEquals(nameWithExtension(endings, "svg", "Board"), "Board.svg");
  assertEquals(nameWithExtension(".pn.pn.pn".repeat(20_000), "png").endsWith(".png"), true);
  // Prototype names and script-shaped text are only text.
  assertEquals(nameWithExtension("__proto__", "png"), "__proto__.png");
  assertEquals(nameWithExtension("constructor.svg", "png"), "constructor.png");
  assertEquals(nameWithExtension("<script>x</script>.svg", "png"), "<script>x</script>.png");
  // A look-alike letter is not one of the endings.
  assertEquals(nameWithExtension("Trip.\u0455vg", "png"), "Trip.\u0455vg.png");
  assertEquals(nameWithExtension("Trip.pn\u0261", "svg"), "Trip.pn\u0261.svg");
});

Deno.test("withExtension: the folder is kept as typed and the name follows nameWithExtension (#4116)", () => {
  assertEquals(
    withExtension("D:\\Exports\\Checkout service.svg", "png"),
    "D:\\Exports\\Checkout service.png",
  );
  assertEquals(withExtension("D:/Exports/v1.2 plan", "pdf"), "D:/Exports/v1.2 plan.pdf");
  assertEquals(
    withExtension("D:\\Exports\\.svg", "png", "Trip budget"),
    "D:\\Exports\\Trip budget.png",
  );
  // A folder alone is not given a name; the export asks for one.
  assertEquals(withExtension("D:\\Exports\\", "png", "Trip budget"), "D:\\Exports\\");
  // A folder with a dot in it is not read as an ending.
  assertEquals(withExtension("D:\\Old.svg\\Trip", "png"), "D:\\Old.svg\\Trip.png");
  assertEquals(withExtension("Trip.svg", "png"), "Trip.png");
});
