/**
 * @module
 * The SVG drawing context (#1735, ADR-0513): what the painter's 2D calls become as SVG text, and
 * that nothing a block holds (a script-shaped name, quotes, control characters, an address) can
 * reach the document as markup. Hostile input is drawn as text, held to the limits, or ignored.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { colorOf, escapeXml, fontParts, SvgContext, type TextMeasure } from "../src/svgContext.ts";
import { cornerRadii, formatNumber, IDENTITY, SvgPath, sweepOf } from "../src/svgPath.ts";

/**
 * Checks a document is well formed enough for any SVG reader: every tag is closed in order, every
 * attribute value is quoted, and no character XML cannot hold is in it.
 */
function assertWellFormed(document: string): void {
  const codes = [...document].map((character) => character.codePointAt(0) ?? 0);
  assertFalse(
    codes.some((code) => code < 0x20 && code !== 9 && code !== 10 && code !== 13),
    "a control character",
  );
  const stack: string[] = [];
  for (const [tag] of document.matchAll(/<[^>]*>/g)) {
    const name = /^<\/?([A-Za-z][\w:-]*)/.exec(tag)?.[1];
    assert(name !== undefined, `a tag with no name: ${tag.slice(0, 40)}`);
    if (tag.startsWith("</")) assertEquals(stack.pop(), name, `closing ${name}`);
    else if (!tag.endsWith("/>")) stack.push(name);
    // Every attribute is name="value" with no bare quote inside the value.
    const attributes = tag.replace(/^<\/?[\w:-]+/, "").replace(/\/?>$/, "");
    assertEquals(attributes.replace(/\s+[\w:-]+="[^"]*"/g, "").trim(), "", `attributes of ${name}`);
  }
  assertEquals(stack, []);
}

Deno.test("svg path: numbers are written short, and never as NaN or infinity", () => {
  assertEquals(formatNumber(1.23456), "1.235");
  assertEquals(formatNumber(-0), "0");
  assertEquals(formatNumber(Number.NaN), "0");
  assertEquals(formatNumber(Number.POSITIVE_INFINITY), "0");
  assertEquals(formatNumber(10), "10");
});

Deno.test("svg path: a rectangle is one closed path through the transform", () => {
  const path = new SvgPath();
  path.rect({ ...IDENTITY, shiftX: 10, shiftY: 20 }, 0, 0, 5, 5);
  assertEquals(path.data, "M10 20L15 20L15 25L10 25Z");
  path.clear();
  assert(path.empty);
});

Deno.test("svg path: corner radii read as a canvas does, and one that is not a number is square", () => {
  assertEquals(cornerRadii(4), [4, 4, 4, 4]);
  assertEquals(cornerRadii([1, 2]), [1, 2, 1, 2]);
  assertEquals(cornerRadii([1, 2, 3]), [1, 2, 3, 2]);
  assertEquals(cornerRadii([1, 2, 3, 4]), [1, 2, 3, 4]);
  assertEquals(cornerRadii([{ x: 5, y: 1 }]), [5, 5, 5, 5]);
  for (const hostile of [-3, Number.NaN, Number.POSITIVE_INFINITY, "10", null, undefined, {}]) {
    assertEquals(cornerRadii(hostile), [0, 0, 0, 0]);
  }
});

Deno.test("svg path: a rounded rectangle's corners are cut down together when they overlap", () => {
  const path = new SvgPath();
  path.roundRect(IDENTITY, [0, 0, 10, 10], 100);
  // Radii of 100 on a side of 10 are held to 5: every curve ends within the square.
  const numbers = [...path.data.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
  assert(numbers.every((value) => value >= -0.001 && value <= 10.001), path.data);
  assertStringIncludes(path.data, "C");
  const square = new SvgPath();
  square.roundRect(IDENTITY, [0, 0, 10, 10], 0);
  assertFalse(square.data.includes("C"), "a square corner adds no curve");
  // A negative size is the same box the other way round.
  const flipped = new SvgPath();
  flipped.roundRect(IDENTITY, [10, 10, -10, -10], 0);
  assertEquals(flipped.data, square.data);
});

Deno.test("svg path: an arc turns as a canvas does, a full circle at most once round", () => {
  assertEquals(sweepOf(0, Math.PI, false), Math.PI);
  assertEquals(sweepOf(0, Math.PI, true), Math.PI - Math.PI * 2);
  assertEquals(sweepOf(0, 100, false), Math.PI * 2);
  assertEquals(sweepOf(0, -100, true), -Math.PI * 2);
  assertEquals(sweepOf(1, 1, false), 0);
  const circle = new SvgPath();
  circle.arc(IDENTITY, { x: 5, y: 5, rx: 5, ry: 5, turn: 0 }, 0, Math.PI * 2, false);
  // Four quarter turns, each one cubic curve.
  assertEquals((circle.data.match(/C/g) ?? []).length, 4);
  // A negative radius, or a point that is not a number, adds nothing.
  const none = new SvgPath();
  none.arc(IDENTITY, { x: 0, y: 0, rx: -1, ry: 1, turn: 0 }, 0, 1, false);
  none.arc(IDENTITY, { x: Number.NaN, y: 0, rx: 1, ry: 1, turn: 0 }, 0, 1, false);
  assert(none.empty);
});

Deno.test("svg context: a clip wraps what is drawn until the restore that matches it", () => {
  const context = new SvgContext();
  context.save();
  context.beginPath();
  context.rect(0, 0, 10, 10);
  context.clip();
  context.fillStyle = "#ff0000";
  context.fillRect(0, 0, 20, 20);
  context.restore();
  context.fillStyle = "#00ff00";
  context.fillRect(0, 0, 5, 5);
  const svg = context.svg(50, 50);
  assertWellFormed(svg);
  assertStringIncludes(svg, "<clipPath");
  // The red square is inside the group; the green one is not.
  assert(
    svg.indexOf("#ff0000") < svg.indexOf("</g>") && svg.indexOf("</g>") < svg.indexOf("#00ff00"),
  );
});

Deno.test("svg context: a restore with no save, and a save never restored, leave a well formed picture", () => {
  const context = new SvgContext();
  context.restore();
  context.restore();
  context.beginPath();
  context.rect(0, 0, 4, 4);
  context.clip();
  context.save();
  context.beginPath();
  context.rect(0, 0, 2, 2);
  context.clip();
  context.fill();
  assertWellFormed(context.svg(10, 10));
});

Deno.test("svg context: transforms compose, and a stroke is as wide as the canvas draws it", () => {
  const context = new SvgContext();
  context.scale(2, 2);
  context.translate(5, 5);
  context.strokeStyle = "#112233";
  context.lineWidth = 3;
  context.lineCap = "round";
  context.lineJoin = "bevel";
  context.beginPath();
  context.moveTo(0, 0);
  context.lineTo(10, 0);
  context.stroke();
  const svg = context.svg(100, 100);
  assertStringIncludes(svg, 'd="M10 10L30 10"');
  assertStringIncludes(svg, 'stroke-width="6"');
  assertStringIncludes(svg, 'stroke-linecap="round"');
  assertStringIncludes(svg, 'stroke-linejoin="bevel"');
  assertWellFormed(svg);
  // A line that is not a width draws nothing.
  const bare = new SvgContext();
  bare.lineWidth = 0;
  bare.beginPath();
  bare.moveTo(0, 0);
  bare.lineTo(1, 1);
  bare.stroke();
  assertFalse(bare.svg(5, 5).includes("<path"));
});

Deno.test("svg context: opacity comes from the color and the global alpha together", () => {
  const context = new SvgContext();
  context.globalAlpha = 0.5;
  context.fillStyle = "rgba(10, 20, 30, 0.5)";
  context.fillRect(0, 0, 4, 4);
  const svg = context.svg(8, 8);
  assertStringIncludes(svg, 'fill="#0a141e"');
  assertStringIncludes(svg, 'fill-opacity="0.25"');
});

Deno.test("svg context: text is escaped, aligned and set in its font", () => {
  const context = new SvgContext();
  context.font = 'italic 600 14px "Noto Sans", sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#abcdef";
  context.fillText('<script>alert("x")</script> & \u0001 more', 5, 6);
  const svg = context.svg(20, 20);
  assertWellFormed(svg);
  assertFalse(svg.includes("<script"), "script-shaped text is text");
  assertStringIncludes(svg, "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp;  more");
  assertStringIncludes(svg, 'font-weight="600"');
  assertStringIncludes(svg, 'font-style="italic"');
  assertStringIncludes(svg, 'text-anchor="middle"');
  assertStringIncludes(svg, 'dominant-baseline="central"');
  assertStringIncludes(svg, 'font-family="&quot;Noto Sans&quot;, sans-serif"');
  // Empty text, and a place that is not a number, draw nothing.
  const none = new SvgContext();
  none.fillText("", 0, 0);
  none.fillText("x", Number.NaN, 0);
  assertFalse(none.svg(5, 5).includes("<text"));
});

/**
 * A stand-in measure of a font whose box reaches 1.069 sizes over the letters and 0.293 under them
 * (Noto Sans), told from the baseline it is set to as a canvas does: "top" is the em box's top.
 */
function notoMeasure(): TextMeasure {
  return {
    font: "10px sans-serif",
    textBaseline: "alphabetic",
    measureText(text) {
      const { size } = fontParts(this.font);
      // How far the letters stand under each line a text can be drawn from.
      const drop = this.textBaseline === "top" ? 0.88 : this.textBaseline === "middle" ? 0.38 : 0;
      return {
        width: text.length * size * 0.5,
        fontBoundingBoxAscent: (1.069 - drop) * size,
        fontBoundingBoxDescent: (0.293 + drop) * size,
      };
    },
  };
}

Deno.test("svg context: text drawn from its top is placed by its letters, where the canvas puts them", () => {
  const context = new SvgContext({ measure: notoMeasure() });
  context.font = '100px "Noto Sans"';
  context.textBaseline = "top";
  // The font's box is told from the top of the em box, not from the letters.
  assertEquals(Math.round(context.measureText("M").fontBoundingBoxAscent ?? 0), 19);
  context.fillText("Web app", 10, 50);
  context.textBaseline = "middle";
  context.fillText("Chip", 10, 50);
  context.textBaseline = "alphabetic";
  context.fillText("Plain", 10, 50);
  const svg = context.svg(200, 200);
  assertStringIncludes(svg, 'x="10" y="138"');
  assertStringIncludes(svg, 'x="10" y="88"');
  assertStringIncludes(svg, 'x="10" y="50"');
  assertFalse(svg.includes("dominant-baseline"), "programs that ignore it place the text the same");
  assertWellFormed(svg);
});

Deno.test("svg context: a font whose box is missing or no number keeps the nearest SVG baseline", () => {
  for (const ascent of [undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    const measure: TextMeasure = {
      font: "",
      textBaseline: "alphabetic",
      measureText: () =>
        ascent === undefined ? { width: 1 } : {
          width: 1,
          fontBoundingBoxAscent: ascent,
        },
    };
    const context = new SvgContext({ measure });
    context.textBaseline = "top";
    context.fillText("x", 1, 7);
    const svg = context.svg(10, 10);
    assertStringIncludes(svg, 'y="7"');
    assertStringIncludes(svg, 'dominant-baseline="text-before-edge"');
  }
});

Deno.test("svg context: right to left text, emoji and a name made of quotes stay text", () => {
  const context = new SvgContext();
  const family = String.fromCodePoint(0x1f469, 0x200d, 0x1f467, 0x20, 0x1f600);
  for (const text of ["שלום", family, "\"'><img src=x onerror=alert(1)>"]) {
    context.fillText(text, 0, 0);
  }
  const svg = context.svg(10, 10);
  assertWellFormed(svg);
  assertFalse(/<img/.test(svg));
});

Deno.test("svg context: a color that is not one the painter writes is drawn black, never as markup", () => {
  assertEquals(colorOf('red" onload="alert(1)'), null);
  assertEquals(colorOf("url(#x)"), null);
  assertEquals(colorOf(12), null);
  assertEquals(colorOf("#FFF"), { color: "#ffffff", opacity: 1 });
  assertEquals(colorOf("#ff000080")?.color, "#ff0000");
  assertEquals(colorOf("rgba(300, 0, 0, 2)"), { color: "#ff0000", opacity: 1 });
  const context = new SvgContext();
  context.fillStyle = 'red" onload="alert(1)';
  context.fillRect(0, 0, 1, 1);
  const svg = context.svg(2, 2);
  assertStringIncludes(svg, 'fill="#000000"');
  assertFalse(svg.includes("onload"));
});

Deno.test("svg context: font text is read into its parts, and anything else is the default", () => {
  assertEquals(fontParts("600 14px Inter"), {
    style: "normal",
    weight: "600",
    size: 14,
    family: "Inter",
  });
  assertEquals(fontParts("bold 13.5px serif").weight, "700");
  assertEquals(fontParts("not a font"), {
    style: "normal",
    weight: "400",
    size: 14,
    family: "sans-serif",
  });
  assertEquals(escapeXml("a<b>&\"'"), "a&lt;b&gt;&amp;&quot;&#39;");
});

Deno.test("svg context: a paper's lift is one blurred shape under it, never the canvas's trick", () => {
  const context = new SvgContext();
  context.dropShadow(
    { layers: [{ x: 0, y: 4, blur: 10, spread: 0, color: 0x1e1c14, alpha: 0.16 }], radius: 2 },
    { x: 0, y: 0, w: 100, h: 80 },
  );
  const svg = context.svg(100, 100);
  assertWellFormed(svg);
  assertStringIncludes(svg, "<feGaussianBlur");
  assertStringIncludes(svg, 'fill="#1e1c14"');
  assertStringIncludes(svg, 'fill-opacity="0.16"');
});

Deno.test("svg context: a picture is an element with a token the encoder fills", () => {
  const context = new SvgContext();
  const picture = new OffscreenCanvas(40, 30);
  context.drawImage(picture, 1, 2, 10, 10);
  context.drawImage(picture, 0, 0, 20, 15, 5, 5, 40, 30);
  assertEquals(context.pictures.length, 1, "one picture drawn twice is encoded once");
  const encoded = context.svg(50, 50, { width: 50, height: 50 }, ["data:image/png;base64,AAAA"]);
  assertWellFormed(encoded);
  assertStringIncludes(encoded, 'xlink:href="data:image/png;base64,AAAA"');
  assertStringIncludes(encoded, 'viewBox="0 0 20 15"');
  // A picture the encoder could not make is one blank pixel, and the document still reads.
  const blank = context.svg(50, 50, { width: 50, height: 50 }, [undefined]);
  assertFalse(blank.includes("\u0001"));
  // A place that is not a number draws nothing.
  const none = new SvgContext();
  none.drawImage(picture, Number.NaN, 0, 1, 1);
  assertEquals(none.pictures.length, 0);
});

Deno.test("svg context: the shown size may be cut down while the units stay the board's", () => {
  const svg = new SvgContext().svg(200_000, 100_000, { width: 100_000, height: 50_000 });
  assertStringIncludes(svg, 'width="100000" height="50000" viewBox="0 0 200000 100000"');
});
