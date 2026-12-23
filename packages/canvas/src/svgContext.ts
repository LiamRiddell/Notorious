/**
 * @module
 * A 2D drawing context that writes an SVG picture instead of pixels (#1735, ADR-0513). Every kind
 * paints itself through the `ImageContext` calls (its `drawShape` on a `CanvasPen`, its text laid
 * out as the GPU lays it out), so handing the same painter this context gives the board's own
 * geometry as vector paths and text: shapes, lines and drawings stay crisp at any size, text stays
 * text, and a picture is embedded as an image.
 *
 * The context writes in the picture's pixels, one to a board unit, so the SVG needs no outer
 * transform; a clip is a `clipPath` the clipped drawing sits inside; a paper's lift is one blurred
 * shape under it. Everything it writes is built from numbers it formats itself and text it
 * escapes: no script, no event handler and no address but the pictures it embeds as `data:`.
 *
 * ```mermaid
 * flowchart LR
 *   PAINTER["SelectionPainter"] -->|"ImageContext calls"| CONTEXT["SvgContext"]
 *   CONTEXT --> PATHS["SvgPath: device space cubics"]
 *   CONTEXT --> TEXT["text, transform, font"]
 *   CONTEXT --> DEFS["clipPath, blur filters"]
 *   PATHS & TEXT & DEFS --> FILE["svg(): one document"]
 * ```
 */
import type { LiftBox, PaperLift } from "./paperLift.ts";
import { cssHex } from "./selectionImage.ts";
import type { PaintingContext } from "./selectionImage.ts";
import { compose, formatNumber, IDENTITY, stretchOf, SvgPath, type Transform } from "./svgPath.ts";

/**
 * The color a style that is no color the painter writes is drawn in: black, never markup.
 */
const BLACK = cssHex(0);

/**
 * What the context measures text with: a real canvas context, or a stand in.
 */
export interface TextMeasure {
  font: string;
  /**
   * Which line of the text the font's box is measured from, as on a canvas.
   */
  textBaseline: CanvasTextBaseline;
  measureText(text: string): TextMeasurement;
}

/**
 * What measuring a text answers: its width and, where the canvas gives them, the font's box.
 */
export interface TextMeasurement {
  readonly width: number;
  readonly fontBoundingBoxAscent?: number;
  readonly fontBoundingBoxDescent?: number;
  readonly actualBoundingBoxAscent?: number;
}

/**
 * What an SVG context is made with.
 */
export interface SvgContextOptions {
  /**
   * Measures text as the page does; without it a character is taken as half a size wide.
   */
  readonly measure?: TextMeasure;
}

/**
 * The state a `save` keeps and a `restore` brings back.
 */
interface State {
  fillStyle: OffscreenCanvasRenderingContext2D["fillStyle"];
  strokeStyle: OffscreenCanvasRenderingContext2D["strokeStyle"];
  globalAlpha: number;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  transform: Transform;
}

/**
 * One `save`: the state to return to, and how many clip groups were opened since.
 */
interface Saved {
  readonly state: State;
  groups: number;
}

/**
 * A color written as a CSS color of the forms the painter uses (`#rrggbb`, `rgb()`, `rgba()`),
 * with its opacity apart; null for any other text, which is drawn black.
 */
export function colorOf(style: unknown): { color: string; opacity: number } | null {
  if (typeof style !== "string") return null;
  const text = style.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return { color: text, opacity: 1 };
  if (/^#[0-9a-f]{3}$/.test(text)) {
    return { color: `#${[...text.slice(1)].map((digit) => digit + digit).join("")}`, opacity: 1 };
  }
  if (/^#[0-9a-f]{8}$/.test(text)) {
    return { color: text.slice(0, 7), opacity: Number.parseInt(text.slice(7), 16) / 255 };
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)$/
    .exec(text);
  if (rgb === null) return null;
  const channel = (value: string | undefined) => Math.min(255, Number(value));
  const alpha = rgb[4] === undefined ? 1 : Math.min(1, Math.max(0, Number(rgb[4])));
  const color = cssHex((channel(rgb[1]) << 16) | (channel(rgb[2]) << 8) | channel(rgb[3]));
  return Number.isFinite(alpha) ? { color, opacity: alpha } : null;
}

/**
 * Text made safe to sit between tags and inside quotes: the five characters markup uses are
 * written as entities, and every character XML cannot hold is dropped.
 */
export function escapeXml(text: string): string {
  return [...text].filter(holdsInXml).join("")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Whether XML 1.0 can hold the character: tab, line feed, carriage return and everything from a
 * space up, but not the control characters or the two noncharacters at the end of the plane.
 */
function holdsInXml(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  if (code === 0x9 || code === 0xa || code === 0xd) return true;
  return code >= 0x20 && code !== 0xfffe && code !== 0xffff;
}

/**
 * A font as a canvas names it (`italic 600 14px "Face", sans-serif`) read into the parts an SVG
 * text carries; the default 14 pixel sans serif for text that is no font.
 */
export function fontParts(
  font: string,
): { style: string; weight: string; size: number; family: string } {
  const read =
    /^\s*((?:(?:italic|oblique|normal|small-caps|bold|bolder|lighter|\d{3})\s+)*)(\d+(?:\.\d+)?)px\s*(.*)$/i
      .exec(font);
  if (read === null) return { style: "normal", weight: "400", size: 14, family: "sans-serif" };
  const words = (read[1] ?? "").toLowerCase().split(/\s+/).filter((word) => word !== "");
  const weight = words.find((word) => /^\d{3}$|^bold(?:er)?$|^lighter$/.test(word)) ?? "400";
  const style = words.includes("italic")
    ? "italic"
    : words.includes("oblique")
    ? "oblique"
    : "normal";
  return {
    style,
    weight: weight === "bold" ? "700" : weight,
    size: Number(read[2]),
    family: (read[3] ?? "").trim() || "sans-serif",
  };
}

/**
 * The SVG `dominant-baseline` a canvas text baseline stands for.
 */
const BASELINES: Readonly<Record<string, string>> = Object.freeze({
  top: "text-before-edge",
  hanging: "hanging",
  middle: "central",
  alphabetic: "alphabetic",
  ideographic: "ideographic",
  bottom: "text-after-edge",
});

/**
 * The SVG `text-anchor` a canvas text alignment stands for.
 */
const ANCHORS: Readonly<Record<string, string>> = Object.freeze({
  left: "start",
  start: "start",
  center: "middle",
  right: "end",
  end: "end",
});

/**
 * The most characters one picture's drawing holds before it is refused as too large: 16 MB, what
 * an answer to an agent carries, so a board that cannot be answered stops being built at once.
 */
export const MAX_SVG_CHARACTERS = 16 * 1024 * 1024;

/**
 * What a picture's address is held by until the picture is encoded: a control character no text
 * can hold (`escapeXml` drops it), around the picture's number.
 */
const TOKEN = "\u0001";

/**
 * The address a picture that could not be encoded is drawn with: one transparent pixel.
 */
export const BLANK_PICTURE =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/**
 * A 2D context that records what the painter draws as an SVG document.
 */
export class SvgContext implements PaintingContext {
  fillStyle: OffscreenCanvasRenderingContext2D["fillStyle"] = BLACK;
  strokeStyle: OffscreenCanvasRenderingContext2D["strokeStyle"] = BLACK;
  globalAlpha = 1;
  lineWidth = 1;
  lineCap: CanvasLineCap = "butt";
  lineJoin: CanvasLineJoin = "miter";
  textAlign: CanvasTextAlign = "start";
  textBaseline: CanvasTextBaseline = "alphabetic";
  shadowColor = "transparent";
  shadowBlur = 0;
  shadowOffsetX = 0;
  shadowOffsetY = 0;
  readonly #options: SvgContextOptions;
  readonly #body: string[] = [];
  readonly #defs: string[] = [];
  readonly #path = new SvgPath();
  readonly #saved: Saved[] = [];
  readonly #pictures = new Map<CanvasImageSource, number>();
  /**
   * How far each font's letters stand under the line a text is drawn from, by baseline and font.
   */
  readonly #drops = new Map<string, number | null>();
  #characters = 0;
  #font = "14px sans-serif";
  #transform: Transform = IDENTITY;
  #groups = 0;
  #ids = 0;

  constructor(options: SvgContextOptions = {}) {
    this.#options = options;
  }

  get font(): string {
    return this.#font;
  }

  set font(value: string) {
    this.#font = value;
    if (this.#options.measure !== undefined) this.#options.measure.font = value;
  }

  /**
   * The pictures drawn so far, each once, in the order the tokens in the document number them:
   * the caller encodes them and hands the addresses to `svg`.
   */
  get pictures(): readonly CanvasImageSource[] {
    return [...this.#pictures.keys()];
  }

  /**
   * How many characters of drawing were written, for a picture too large to hold.
   */
  get characters(): number {
    return this.#characters;
  }

  save(): void {
    this.#saved.push({ state: this.#state(), groups: 0 });
  }

  restore(): void {
    const saved = this.#saved.pop();
    if (saved === undefined) return;
    for (let index = 0; index < saved.groups; index++) this.#body.push("</g>");
    this.#groups -= saved.groups;
    const { state } = saved;
    this.fillStyle = state.fillStyle;
    this.strokeStyle = state.strokeStyle;
    this.globalAlpha = state.globalAlpha;
    this.lineWidth = state.lineWidth;
    this.lineCap = state.lineCap;
    this.lineJoin = state.lineJoin;
    this.font = state.font;
    this.textAlign = state.textAlign;
    this.textBaseline = state.textBaseline;
    this.#transform = state.transform;
  }

  translate(x: number, y: number): void {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      this.#transform = compose(this.#transform, {
        scaleX: 1,
        shearY: 0,
        shearX: 0,
        scaleY: 1,
        shiftX: x,
        shiftY: y,
      });
    }
  }

  rotate(angle: number): void {
    if (!Number.isFinite(angle)) return;
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    this.#transform = compose(this.#transform, {
      scaleX: cos,
      shearY: sin,
      shearX: -sin,
      scaleY: cos,
      shiftX: 0,
      shiftY: 0,
    });
  }

  scale(x: number, y: number): void {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      this.#transform = compose(this.#transform, {
        scaleX: x,
        shearY: 0,
        shearX: 0,
        scaleY: y,
        shiftX: 0,
        shiftY: 0,
      });
    }
  }

  beginPath(): void {
    this.#path.clear();
  }

  closePath(): void {
    this.#path.close();
  }

  moveTo(x: number, y: number): void {
    this.#path.moveTo(this.#transform, x, y);
  }

  lineTo(x: number, y: number): void {
    this.#path.lineTo(this.#transform, x, y);
  }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    this.#path.quadraticTo(this.#transform, cx, cy, x, y);
  }

  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    this.#path.cubicTo(this.#transform, [c1x, c1y, c2x, c2y], x, y);
  }

  rect(x: number, y: number, w: number, h: number): void {
    if ([x, y, w, h].every(Number.isFinite)) this.#path.rect(this.#transform, x, y, w, h);
  }

  roundRect(x: number, y: number, w: number, h: number, radii?: unknown): void {
    this.#path.roundRect(this.#transform, [x, y, w, h], radii);
  }

  arc(x: number, y: number, radius: number, from: number, to: number, backwards = false): void {
    this.#path.arc(
      this.#transform,
      { x, y, rx: radius, ry: radius, turn: 0 },
      from,
      to,
      backwards,
    );
  }

  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    turn: number,
    from: number,
    to: number,
    backwards = false,
  ): void {
    this.#path.arc(this.#transform, { x, y, rx, ry, turn }, from, to, backwards);
  }

  fill(rule?: unknown): void {
    if (this.#path.empty) return;
    const paint = colorOf(this.fillStyle) ?? { color: BLACK, opacity: 1 };
    this.#shape(this.#path.data, paint, rule === "evenodd" ? ' fill-rule="evenodd"' : "");
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    if (![x, y, w, h].every(Number.isFinite)) return;
    const rectangle = new SvgPath();
    rectangle.rect(this.#transform, x, y, w, h);
    const paint = colorOf(this.fillStyle) ?? { color: BLACK, opacity: 1 };
    this.#shape(rectangle.data, paint, "");
  }

  stroke(): void {
    if (this.#path.empty) return;
    const paint = colorOf(this.strokeStyle) ?? { color: BLACK, opacity: 1 };
    const width = this.lineWidth * stretchOf(this.#transform);
    if (!(width > 0) || !Number.isFinite(width)) return;
    this.#push(
      `<path d="${this.#path.data}" fill="none" stroke="${paint.color}"` +
        `${this.#opacity("stroke-opacity", paint.opacity)} stroke-width="${formatNumber(width)}"` +
        `${this.lineCap === "butt" ? "" : ` stroke-linecap="${this.lineCap}"`}` +
        `${this.lineJoin === "miter" ? "" : ` stroke-linejoin="${this.lineJoin}"`}/>`,
    );
  }

  clip(rule?: unknown): void {
    if (this.#path.empty) return;
    const id = `c${++this.#ids}`;
    const evenodd = rule === "evenodd" ? ' clip-rule="evenodd"' : "";
    this.#defs.push(
      `<clipPath id="${id}"><path d="${this.#path.data}"${evenodd}/></clipPath>`,
    );
    this.#push(`<g clip-path="url(#${id})">`);
    this.#groups++;
    // A clip belongs to the innermost `save`, which closes its group at the matching `restore`.
    const saved = this.#saved.at(-1);
    if (saved !== undefined) saved.groups++;
  }

  fillText(text: string, x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || text === "") return;
    // Text keeps its font, its place and its turn: the transform and the anchor, set by its letters.
    const paint = colorOf(this.fillStyle) ?? { color: BLACK, opacity: 1 };
    const font = fontParts(this.#font);
    const at = this.#transform;
    const drop = this.#letterDrop();
    this.#push(
      `<text transform="matrix(${
        [at.scaleX, at.shearY, at.shearX, at.scaleY, at.shiftX, at.shiftY].map(formatNumber).join(
          " ",
        )
      })" ` +
        `x="${formatNumber(x)}" y="${formatNumber(y + (drop ?? 0))}" fill="${paint.color}"${
          this.#opacity("fill-opacity", paint.opacity)
        } ` +
        `font-family="${escapeXml(font.family)}" font-size="${formatNumber(font.size)}" ` +
        `font-weight="${font.weight}"${
          font.style === "normal" ? "" : ` font-style="${font.style}"`
        }` +
        `${
          this.textAlign === "start" || this.textAlign === "left"
            ? ""
            : ` text-anchor="${ANCHORS[this.textAlign] ?? "start"}"`
        }` +
        `${
          drop !== null
            ? ""
            : ` dominant-baseline="${BASELINES[this.textBaseline] ?? "alphabetic"}"`
        }` +
        ` xml:space="preserve">${escapeXml(text)}</text>`,
    );
  }

  /**
   * How far under the line this context draws text from its letters stand, in the text's own units,
   * so the document can place every text by its letters. A canvas draws from the top of the em box,
   * which SVG has no word for (its `text-before-edge` is the font's box, which is taller), and many
   * programs that open an SVG ignore `dominant-baseline`. Both boxes are measured from the same
   * font, so the difference of what lies above them is the way down. Null when it cannot be
   * measured: the nearest SVG word is written then.
   */
  #letterDrop(): number | null {
    if (this.textBaseline === "alphabetic") return 0;
    const key = `${this.textBaseline} ${this.#font}`;
    const known = this.#drops.get(key);
    if (known !== undefined) return known;
    const from = this.measureText("M").fontBoundingBoxAscent;
    const letters = this.#measuredFrom("alphabetic", "M").fontBoundingBoxAscent;
    const drop = from === undefined || letters === undefined ? Number.NaN : letters - from;
    const kept = Number.isFinite(drop) ? drop : null;
    this.#drops.set(key, kept);
    return kept;
  }

  measureText(text: string): TextMeasurement {
    return this.#measuredFrom(this.textBaseline, text);
  }

  /**
   * Measures `text` in this font from `baseline`, as a canvas set to both does: the font's box is
   * told from the baseline, so a measure left on another one puts the words in the wrong place.
   */
  #measuredFrom(baseline: CanvasTextBaseline, text: string): TextMeasurement {
    const measure = this.#options.measure;
    if (measure !== undefined) {
      measure.textBaseline = baseline;
      return measure.measureText(text);
    }
    return { width: [...text].length * fontParts(this.#font).size * 0.5 };
  }

  /**
   * A picture, drawn at its own size, into a place, or a part of it into a place. The element holds
   * a token for the picture's address, which `svg` replaces once the picture is encoded.
   */
  drawImage(
    image: CanvasImageSource,
    ...place:
      | readonly [number, number]
      | readonly [number, number, number, number]
      | readonly [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ]
  ): void {
    if (!place.every(Number.isFinite)) return;
    // The picture is written with a token for its address, which the encoder fills in later.
    const number = this.#pictures.get(image) ?? this.#pictures.size;
    this.#pictures.set(image, number);
    const address = `${TOKEN}${number}${TOKEN}`;
    const size = naturalSize(image);
    const at = this.#transform;
    const matrix = `matrix(${
      [at.scaleX, at.shearY, at.shearX, at.scaleY, at.shiftX, at.shiftY].map(formatNumber).join(" ")
    })`;
    const opacity = this.#opacity("opacity", this.globalAlpha);
    if (place.length === 8) {
      const [sx, sy, sw, sh, dx, dy, dw, dh] = place;
      this.#push(
        `<g transform="${matrix}"${opacity}><svg x="${formatNumber(dx)}" y="${
          formatNumber(dy)
        }" width="${formatNumber(dw)}" ` +
          `height="${formatNumber(dh)}" viewBox="${formatNumber(sx)} ${formatNumber(sy)} ${
            formatNumber(sw)
          } ${formatNumber(sh)}" ` +
          `preserveAspectRatio="none" overflow="hidden"><image xlink:href="${address}" ` +
          `width="${formatNumber(size.w)}" height="${
            formatNumber(size.h)
          }" preserveAspectRatio="none"/></svg></g>`,
      );
      return;
    }
    const [dx, dy, dw = size.w, dh = size.h] = place;
    this.#push(
      `<image transform="${matrix}"${opacity} x="${formatNumber(dx)}" y="${
        formatNumber(dy)
      }" width="${formatNumber(dw)}" ` +
        `height="${formatNumber(dh)}" xlink:href="${address}" preserveAspectRatio="none"/>`,
    );
  }

  /**
   * A paper's lift as one blurred shape under it per layer, which `paintLiftShadows` hands over
   * instead of the canvas's shadow trick (a shape painted off the picture, its shadow thrown back).
   */
  dropShadow(lift: PaperLift, box: LiftBox): void {
    const stretch = stretchOf(this.#transform);
    const radius = Math.max(0, Math.min(lift.radius, box.w / 2, box.h / 2));
    for (const layer of lift.layers) {
      const id = `s${++this.#ids}`;
      const deviation = Math.max(0, layer.blur * stretch / 2);
      this.#defs.push(
        `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%">` +
          `<feGaussianBlur stdDeviation="${formatNumber(deviation)}"/></filter>`,
      );
      const shadow = new SvgPath();
      const grow = layer.spread;
      const w = Math.max(0, box.w + grow * 2);
      const h = Math.max(0, box.h + grow * 2);
      shadow.roundRect(
        this.#transform,
        [box.x - grow + layer.x, box.y - grow + layer.y, w, h],
        Math.max(0, radius + grow),
      );
      this.#push(
        `<path d="${shadow.data}" fill="${cssHex(layer.color)}"` +
          `${this.#opacity("fill-opacity", layer.alpha * this.globalAlpha)} filter="url(#${id})"/>`,
      );
    }
  }

  /**
   * The finished document: a root whose drawing is `width` by `height` units, shown `shown` pixels
   * across (the same unless it is cut down to a size a viewer holds), the clips and filters, then
   * the drawing, each picture's token replaced by its address in `addresses` (a blank pixel for
   * one with none). Any group left open by a missing `restore` is closed.
   */
  svg(
    width: number,
    height: number,
    shown: { readonly width: number; readonly height: number } = { width, height },
    addresses: readonly (string | undefined)[] = [],
  ): string {
    const closing = "</g>".repeat(Math.max(0, this.#groups));
    const size = `width="${formatNumber(shown.width)}" height="${formatNumber(shown.height)}"`;
    const document = `<svg xmlns="http://www.w3.org/2000/svg" ` +
      `xmlns:xlink="http://www.w3.org/1999/xlink" ${size} ` +
      `viewBox="0 0 ${formatNumber(width)} ${formatNumber(height)}">` +
      (this.#defs.length === 0 ? "" : `<defs>${this.#defs.join("")}</defs>`) +
      `${this.#body.join("")}${closing}</svg>`;
    return document.replace(
      new RegExp(`${TOKEN}(\\d+)${TOKEN}`, "g"),
      (_token, number: string) => addresses[Number(number)] ?? BLANK_PICTURE,
    );
  }

  #state(): State {
    return {
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      globalAlpha: this.globalAlpha,
      lineWidth: this.lineWidth,
      lineCap: this.lineCap,
      lineJoin: this.lineJoin,
      font: this.#font,
      textAlign: this.textAlign,
      textBaseline: this.textBaseline,
      transform: this.#transform,
    };
  }

  /**
   * An opacity attribute for `own` times the context's global alpha, none when fully opaque.
   */
  #opacity(name: string, own: number): string {
    const value = Math.max(0, Math.min(1, own * (name === "opacity" ? 1 : this.globalAlpha)));
    return value >= 1 || !Number.isFinite(value) ? "" : ` ${name}="${formatNumber(value)}"`;
  }

  #shape(data: string, paint: { color: string; opacity: number }, extra: string): void {
    this.#push(
      `<path d="${data}" fill="${paint.color}"${
        this.#opacity("fill-opacity", paint.opacity)
      }${extra}/>`,
    );
  }

  #push(element: string): void {
    this.#characters += element.length;
    this.#body.push(element);
  }
}

/**
 * A picture's own size, from the `width` and `height` a bitmap or an image carries; 1 by 1 for
 * one that has none, which a caller always places with a size of its own.
 */
function naturalSize(image: CanvasImageSource): { w: number; h: number } {
  const w = "width" in image && typeof image.width === "number" ? image.width : 1;
  const h = "height" in image && typeof image.height === "number" ? image.height : 1;
  return { w: w > 0 ? w : 1, h: h > 0 ? h : 1 };
}
