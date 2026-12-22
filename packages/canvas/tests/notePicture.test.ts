/**
 * @module
 * A note painted into a picture as its card draws it (#1227): a painted note holds its results at
 * the right in the result color, each expression in the kit's syntax colors, the icon and title on
 * the header, an error's alert and message, headings, prose, the Total strip and a folded note's
 * answer; the note's own ink colors every part as its card's does; rows past the card are not
 * painted. Through the selection painter, a source that reads notes paints them so and one that
 * does not paints them as before. Hostile sizes, script-shaped and right-to-left text, prototype
 * words and an oversized line are painted as text, cut to the room, or not at all.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { BACKGROUND_BAND_ROWS } from "../src/imageBackground.ts";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { forcedSceneTheme } from "../src/contrastTheme.ts";
import { MAX_LINE_CHARACTERS } from "../src/noteLayout.ts";
import { fittedText, NOTE_PICTURE, type PaintedNote, paintNote } from "../src/notePicture.ts";
import { type SceneTheme } from "../src/sceneTheme.ts";
import { FALLBACK_NOTE_COLORS, FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import {
  cssHex,
  type ImageContext,
  imageSize,
  paintBlock,
  SelectionPainter,
} from "../src/selectionImage.ts";

/**
 * A note with its defaults filled in.
 */
function note(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 400,
    title: "To buy",
    text: "adapters = 2 * 8 GBP",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The Packing board's "To buy" note, as the app reads it for a picture.
 */
function toBuy(fields: Partial<PaintedNote> = {}): PaintedNote {
  return {
    title: "To buy",
    placeholder: false,
    // A heading, an expression in its colored pieces with its result, and a line of prose.
    rows: [
      { kind: "heading", text: "Shops" },
      {
        kind: "line",
        pieces: [
          { text: "adapters", color: "variable" },
          { text: " ", color: null },
          { text: "=", color: "operator" },
          { text: " 2 * 8 ", color: null },
          { text: "GBP", color: "unit" },
        ],
        result: "£16.00",
      },
      { kind: "text", text: "Ask at the hotel" },
    ],
    // A Solve note with its Total, and the icons as small shapes of path data.
    solve: true,
    total: "£41.00",
    totalLabel: "Total",
    icon: "M0 0L960 -960Z",
    alert: "M0 0L1 -1Z",
    ...fields,
  };
}

/**
 * One text painted: what, where, and in which color, font, alignment and opacity.
 */
interface Painted {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly font: string;
  readonly align: string;
  readonly alpha: number;
}

/**
 * A 2D context with the texts it painted and the colors it filled shapes with.
 */
type PaintingContext = ImageContext & {
  readonly texts: Painted[];
  readonly fills: string[];
};

/**
 * A context that records the texts it paints and the colors it fills shapes with. Every character
 * is eight pixels wide.
 */
function paintingContext(): PaintingContext {
  const texts: Painted[] = [];
  const fills: string[] = [];
  const nothing = () => {};
  const context: PaintingContext = {
    texts,
    fills,
    // The fields a painter sets, kept as set.
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "top",
    // Paths are not kept: only the colors they are filled with.
    beginPath: nothing,
    closePath: nothing,
    moveTo: nothing,
    lineTo: nothing,
    quadraticCurveTo: nothing,
    bezierCurveTo: nothing,
    rect: nothing,
    roundRect: nothing,
    arc: nothing,
    ellipse: nothing,
    fill: () => void fills.push(String(context.fillStyle)),
    stroke: nothing,
    fillRect: () => void fills.push(`rect ${String(context.fillStyle)}`),
    // Each text with the color, font, alignment and opacity it is painted in.
    fillText: (text: string, x: number, y: number) =>
      void texts.push({
        text,
        x,
        y,
        color: String(context.fillStyle),
        font: context.font,
        align: context.textAlign,
        alpha: context.globalAlpha,
      }),
    // Every character eight pixels wide, as a monospace font at its size.
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: nothing,
    restore: nothing,
    translate: nothing,
    rotate: nothing,
    scale: nothing,
    clip: nothing,
  };
  return context;
}

/**
 * The text painted reading `text`, failing when there is none.
 */
function paintedText(texts: readonly Painted[], text: string): Painted {
  const found = texts.find((painted) => painted.text === text);
  if (found === undefined) {
    throw new Error(`"${text}" was not painted; painted: ${texts.map((one) => one.text)}`);
  }
  return found;
}

/**
 * The color a syntax category is painted in, in the fallback theme.
 */
function syntax(category: string): string {
  return cssHex(FALLBACK_NOTE_COLORS.syntax.get(category) ?? 0);
}

Deno.test("note picture: a painted note holds its results, at the right in the result color", () => {
  const context = paintingContext();
  paintNote(context, note(), toBuy(), FALLBACK_THEME);
  const result = paintedText(context.texts, "£16.00");
  assertEquals(result.color, cssHex(FALLBACK_THEME.result));
  assertEquals(result.align, "right");
  assertEquals(result.x, 320 - NOTE_PICTURE.side);
  assert(result.font.includes(FALLBACK_THEME.fontCanvasMono), "the result is in the canvas mono");
  assert(result.font.startsWith("500 "), "the result is the mono's medium weight");
  // On the same row as its expression, the second row: after the heading.
  const expression = paintedText(context.texts, "adapters");
  assertEquals(expression.y, result.y);
  assertEquals(expression.x, NOTE_PICTURE.side);
});

Deno.test("note picture: an expression is painted piece by piece in the kit's syntax colors", () => {
  const context = paintingContext();
  paintNote(context, note(), toBuy(), FALLBACK_THEME);
  assertEquals(paintedText(context.texts, "adapters").color, syntax("variable"));
  assertEquals(paintedText(context.texts, "=").color, syntax("operator"));
  assertEquals(paintedText(context.texts, "GBP").color, syntax("unit"));
  // A piece the kit leaves uncolored takes the expression's own color, the number color.
  assertEquals(paintedText(context.texts, " 2 * 8 ").color, syntax("number"));
  // Each piece starts where the one before it ends.
  assertEquals(paintedText(context.texts, "=").x, NOTE_PICTURE.side + 9 * 8);
  // Different categories in different colors, as the card shows them.
  assert(syntax("variable") !== syntax("unit"));
});

Deno.test("note picture: the header holds the icon and the title after it", () => {
  const context = paintingContext();
  paintNote(context, note(), toBuy(), FALLBACK_THEME);
  const title = paintedText(context.texts, "To buy");
  assertEquals(title.x, NOTE_PICTURE.side + NOTE_PICTURE.icon + NOTE_PICTURE.iconGap);
  assertEquals(title.y, NOTE_PICTURE.titleMiddle);
  assertEquals(title.color, cssHex(FALLBACK_THEME.cardForeground));
  assert(title.font.startsWith("600 16px"), title.font);
  // A Solve note's icon is filled in the signal tone.
  assert(context.fills.includes(cssHex(FALLBACK_NOTE_COLORS.icon)), "the icon is painted");
  // With no icon, the title takes its place on the 16 edge.
  const plain = paintingContext();
  const { icon: _icon, ...withoutIcon } = toBuy();
  paintNote(plain, note(), withoutIcon, FALLBACK_THEME);
  assertEquals(paintedText(plain.texts, "To buy").x, NOTE_PICTURE.side);
  assertEquals(plain.fills.includes(cssHex(FALLBACK_NOTE_COLORS.icon)), false);
});

Deno.test("note picture: an empty title paints its placeholder in the subtle color", () => {
  const context = paintingContext();
  const placeholder = toBuy({ title: "Untitled note", placeholder: true });
  paintNote(context, note({ title: "" }), placeholder, FALLBACK_THEME);
  assertEquals(
    paintedText(context.texts, "Untitled note").color,
    cssHex(FALLBACK_NOTE_COLORS.subtle),
  );
});

Deno.test("note picture: headings, prose and the Total strip are painted as the card's", () => {
  const context = paintingContext();
  paintNote(context, note(), toBuy(), FALLBACK_THEME);
  const heading = paintedText(context.texts, "Shops");
  // A heading has no `#` mark (#1742): its text starts at the card's side, in the title size.
  assertEquals(context.texts.some((painted) => painted.text === "# "), false);
  assertEquals(heading.x, NOTE_PICTURE.side);
  assert(heading.font.startsWith("600 20px"), `a level 1 heading's font (${heading.font})`);
  // The first row's middle: the header, its hairline and the body's padding, then half a row.
  const first = NOTE_PICTURE.header + 1 + NOTE_PICTURE.bodyPadding + NOTE_PICTURE.row / 2;
  assertEquals(heading.y, first);
  const prose = paintedText(context.texts, "Ask at the hotel");
  assertEquals(prose.y, first + 2 * NOTE_PICTURE.row);
  assert(prose.font.includes(FALLBACK_THEME.fontCanvas), "prose is in the canvas face");
  // The Total strip under the rows: its label at the left, its value at the right.
  const label = paintedText(context.texts, "Total");
  const value = paintedText(context.texts, "£41.00");
  assertEquals(value.color, cssHex(FALLBACK_THEME.result));
  assertEquals(value.align, "right");
  assertEquals(label.color, cssHex(FALLBACK_THEME.muted));
  assertEquals(label.y, value.y);
  assert(value.y > prose.y);
  assert(context.fills.includes(cssHex(FALLBACK_NOTE_COLORS.strip)), "the strip is filled");
});

Deno.test("note picture: a text note's prose rows are 24 high and it has no Total strip", () => {
  const context = paintingContext();
  const rows = [{ kind: "text" as const, text: "one" }, { kind: "text" as const, text: "two" }];
  paintNote(context, note(), toBuy({ rows, solve: false }), FALLBACK_THEME);
  const one = paintedText(context.texts, "one");
  assertEquals(paintedText(context.texts, "two").y - one.y, NOTE_PICTURE.row);
  assertEquals(context.texts.some((painted) => painted.text === "£41.00"), false);
  // A text note's icon is the quiet ink, not the signal tone.
  assertEquals(context.fills.includes(cssHex(FALLBACK_NOTE_COLORS.icon)), false);
  assert(context.fills.includes(cssHex(FALLBACK_THEME.muted)));
});

Deno.test("note picture: an error paints the alert in place of the result and the message under it", () => {
  const context = paintingContext();
  const rows = [
    { kind: "line" as const, pieces: [{ text: "5 GBP in XYZ", color: null }], error: "Unknown" },
    { kind: "text" as const, text: "after" },
  ];
  paintNote(context, note(), toBuy({ rows }), FALLBACK_THEME);
  const message = paintedText(context.texts, "Unknown");
  assertEquals(message.color, cssHex(FALLBACK_THEME.error));
  assert(context.fills.includes(cssHex(FALLBACK_THEME.error)), "the alert is painted");
  const expression = paintedText(context.texts, "5 GBP in XYZ");
  assert(message.y > expression.y);
  // The row with its message is 48 high.
  assertEquals(paintedText(context.texts, "after").y - expression.y, NOTE_PICTURE.errorRow);
});

Deno.test("note picture: a note's own ink colors its parts, as its card sets every ink token", () => {
  const context = paintingContext();
  const inked = note({ style: { textColor: "#123456" } });
  paintNote(context, inked, toBuy(), FALLBACK_THEME);
  for (const text of ["£16.00", "adapters", "GBP", "Shops", "To buy", "£41.00"]) {
    assertEquals(paintedText(context.texts, text).color, "#123456", text);
  }
  // A Solve note's icon keeps its tone on any fill.
  assert(context.fills.includes(cssHex(FALLBACK_NOTE_COLORS.icon)));
});

Deno.test("note picture: a theme without note colors paints in the light colors", () => {
  const { note: _colors, ...bare } = FALLBACK_THEME;
  const theme: SceneTheme = bare;
  const context = paintingContext();
  paintNote(context, note(), toBuy(), theme);
  assertEquals(paintedText(context.texts, "GBP").color, syntax("unit"));
});

Deno.test("note picture: forced colors paint every part in the system's text color", () => {
  const forced = forcedSceneTheme(FALLBACK_THEME, (color) => color === "CanvasText" ? 0xffffff : 0);
  const context = paintingContext();
  paintNote(context, note(), toBuy(), forced);
  for (const text of ["adapters", "GBP", "£16.00"]) {
    assertEquals(paintedText(context.texts, text).color, "#ffffff", text);
  }
});

Deno.test("note picture: rows past the card's bottom are not painted", () => {
  const rows = Array.from({ length: 400 }, (_, index) => ({
    kind: "text" as const,
    text: `line ${index}`,
  }));
  const context = paintingContext();
  paintNote(context, note({ h: 200 }), toBuy({ rows }), FALLBACK_THEME);
  const painted = context.texts.filter((text) => text.text.startsWith("line "));
  // The rows that start inside the 200 high card: from 65, one each 24.
  assertEquals(painted.length, Math.ceil((200 - 65) / NOTE_PICTURE.row));
  // And no Total strip below the bottom.
  assertEquals(context.texts.some((painted) => painted.text === "£41.00"), false);
});

Deno.test("note picture: a folded note is its header, with its answer at the right", () => {
  const context = paintingContext();
  const folded = toBuy({ folded: { text: "£41.00", total: true } });
  paintNote(context, note({ collapsed: true, h: 56 }), folded, FALLBACK_THEME);
  const answer = paintedText(context.texts, "£41.00");
  assertEquals(answer.align, "right");
  assertEquals(answer.y, NOTE_PICTURE.titleMiddle);
  assertEquals(answer.color, cssHex(FALLBACK_THEME.result));
  assertEquals(context.texts.some((painted) => painted.text === "adapters"), false);
  // A summary that is not the Total is quiet.
  const quiet = paintingContext();
  paintNote(
    quiet,
    note({ collapsed: true, h: 56 }),
    toBuy({ folded: { text: "£16.00", total: false } }),
    FALLBACK_THEME,
  );
  assertEquals(paintedText(quiet.texts, "£16.00").color, cssHex(FALLBACK_THEME.muted));
});

Deno.test("note picture: a long line and a long result are cut to their room with an ellipsis", () => {
  const context = paintingContext();
  const long = "x".repeat(200);
  const rows = [{ kind: "line" as const, pieces: [{ text: long, color: null }], result: long }];
  paintNote(context, note(), toBuy({ rows }), FALLBACK_THEME);
  const pieces = context.texts.filter((painted) => painted.text.startsWith("xx"));
  assertEquals(pieces.length, 2);
  const content = 320 - NOTE_PICTURE.side * 2;
  for (const piece of pieces) {
    assert(piece.text.endsWith("…"), "cut with an ellipsis");
    assert(piece.text.length * 8 <= content, "inside the card");
  }
  // The result keeps at most half the row; the expression has the rest.
  const expression = pieces.find((piece) => piece.align === "left");
  const result = pieces.find((piece) => piece.align === "right");
  assert(expression !== undefined && result !== undefined);
  assert(expression.text.length + result.text.length <= content / 8);
});

Deno.test("note picture: fittedText keeps what fits, cuts the rest, and refuses no room", () => {
  const context = paintingContext();
  assertEquals(fittedText(context, "abc", 24), "abc");
  assertEquals(fittedText(context, "abcdef", 32), "abc…");
  assertEquals(fittedText(context, "abcdef", 8), "…");
  for (const room of [0, -1, 4, Number.NaN]) assertEquals(fittedText(context, "abc", room), "");
  // A line past MAX_LINE_CHARACTERS is cut there whatever the room.
  const long = "y".repeat(MAX_LINE_CHARACTERS * 3);
  const cut = fittedText(context, long, Number.POSITIVE_INFINITY);
  assertEquals(cut.length, MAX_LINE_CHARACTERS + 1);
  assert(cut.endsWith("…"));
});

Deno.test("note picture: hostile text and sizes are painted as text, cut, or not at all", () => {
  for (
    const text of [
      ...TEXT_EDGES,
      ...PROTOTYPE_WORDS,
      "مرحبا بالعالم",
      String.fromCodePoint(0x1f9f3).repeat(3),
    ]
  ) {
    const context = paintingContext();
    const rows = [{ kind: "line" as const, pieces: [{ text, color: text }], result: text }];
    const { total: _total, ...noTotal } = toBuy({ title: text, rows });
    paintNote(context, note(), noTotal, FALLBACK_THEME);
    for (const painted of context.texts) {
      assert(painted.text.length <= MAX_LINE_CHARACTERS + 1, "never past the line limit");
      // A category the kit has no color for, a prototype word among them, takes the number color.
      if (painted.y > NOTE_PICTURE.header && painted.align === "left") {
        assertEquals(painted.color, syntax("number"), JSON.stringify(text.slice(0, 20)));
      }
    }
  }
  for (const size of [{ w: 0, h: 100 }, { w: 100, h: 0 }, { w: Number.NaN, h: 10 }]) {
    const context = paintingContext();
    paintNote(context, note(size), toBuy(), FALLBACK_THEME);
    assertEquals(context.texts, [], JSON.stringify(size));
  }
});

Deno.test("note picture: paintBlock paints a note read for its card, and only a note so", () => {
  const read = paintingContext();
  paintBlock(read, note(), FALLBACK_THEME, toBuy());
  assert(read.texts.some((painted) => painted.text === "£16.00"));
  // Without a reading, the note is painted as the canvas draws it: its lines, with no results.
  const plain = paintingContext();
  paintBlock(plain, note(), FALLBACK_THEME);
  assertEquals(plain.texts.some((painted) => painted.text === "£16.00"), false);
  assert(plain.texts.some((painted) => painted.text === "adapters = 2 * 8 GBP"));
  // A reading handed with another kind is not painted as a note.
  const sticky = paintingContext();
  paintBlock(sticky, note({ kind: "sticky" }), FALLBACK_THEME, toBuy());
  assertEquals(sticky.texts.some((painted) => painted.text === "£16.00"), false);
});

Deno.test("note picture: the selection painter asks for each note as it reaches it", () => {
  const blocks = [note({ id: "a" }), note({ id: "b", x: 400 }), note({ id: "c", kind: "sticky" })];
  const asked: string[] = [];
  const context = paintingContext();
  const source = {
    blocks,
    paths: [],
    theme: FALLBACK_THEME,
    notes: (block: SceneBlock) => {
      asked.push(block.id);
      return block.kind === "note" ? toBuy() : null;
    },
  };
  const size = imageSize({ x: 0, y: 0, w: 720, h: 400 });
  // One block a slice: each note is read only when it is painted. The background is filled first,
  // a band a slice (#3484), and no note is read while it is.
  let now = 0;
  const painter = new SelectionPainter(context, source, size);
  const bands = Math.ceil(size.height / BACKGROUND_BAND_ROWS);
  let slices = 0;
  while (asked.length === 0 && !painter.done) {
    painter.paint(0, () => now++);
    slices++;
  }
  assertEquals(asked.length, 1);
  assertEquals(
    slices <= bands,
    true,
    `the first note is read after ${slices} slices, ${bands} bands`,
  );
  while (!painter.done) painter.paint(0, () => now++);
  assertEquals(asked.toSorted(), ["a", "b", "c"]);
  assertEquals(context.texts.filter((painted) => painted.text === "£16.00").length, 2);
});

Deno.test("note picture: a quote row has its strong rule and a divider its hairline, the text of neither a marker", () => {
  const context = paintingContext();
  const rows = [
    { kind: "text" as const, text: "keep the tickets", rule: "quote" as const },
    { kind: "text" as const, text: "", rule: "divider" as const },
    { kind: "text" as const, text: "after" },
  ];
  paintNote(context, note(), toBuy({ rows, solve: false }), FALLBACK_THEME);
  // The quote's bar is in the strong border color and its words in the quiet ink; the divider's
  // hairline in the border color; plain prose has neither.
  assert(context.fills.includes(`rect ${cssHex(FALLBACK_THEME.frameBorder)}`), "the quote's rule");
  assert(context.fills.includes(`rect ${cssHex(FALLBACK_THEME.border)}`), "the divider's rule");
  assertEquals(paintedText(context.texts, "keep the tickets").color, cssHex(FALLBACK_THEME.muted));
  assertEquals(paintedText(context.texts, "after").color, cssHex(FALLBACK_THEME.cardForeground));
  // A row with no rule paints no rule.
  const plain = paintingContext();
  paintNote(
    plain,
    note(),
    toBuy({ rows: [{ kind: "text" as const, text: "after" }], solve: false }),
    FALLBACK_THEME,
  );
  assertEquals(plain.fills.includes(`rect ${cssHex(FALLBACK_THEME.frameBorder)}`), false);
});
