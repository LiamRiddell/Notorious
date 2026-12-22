/**
 * @module
 *
 * The block sprite: one block drawn on the canvas, with its text, chips, picture and lines.
 */
import { sameRect } from "@notorious/common";
import { Container, Graphics, Rectangle, Sprite, Text, Texture } from "pixi.js";
import type { Rect } from "../camera.ts";
import { turns } from "@notorious/model/blocks";
import {
  type BlockDrawing,
  CARD_PADDING,
  type PicturePlace,
  type TextLook,
} from "../blocks/drawing.ts";
import type { TextStyle } from "../blocks/styleLook.ts";
import { cropToFit } from "../linkLook.ts";
import { partOf, type PicturePart, samePart, shownFrame } from "../pictureCrop.ts";
import { lineFace, type LineResult } from "../noteLayout.ts";
import { glyphDrop, pixiFontBox } from "../lineBox.ts";
import type { SceneTheme } from "../sceneTheme.ts";
import type { BlockForm, TextForm } from "../levelOfDetail.ts";
import { collapsedHeight } from "../renderedRect.ts";
import { drawShapeWithSkeleton } from "../pointedBars.ts";
import { LiftSprite } from "../paperLift.ts";
import { drawsRich } from "../textRuns.ts";
import { richLineParts, richPartCount } from "../richLine.ts";
import {
  ALL_LINES_UP_TO,
  BAR_ALPHA,
  BAR_CHARACTER,
  CLIPPED_LINE_ALPHA,
  cornerRadius,
  drawable,
  type DrawnFrom,
  type LineLayout,
  type LineWindow,
  NO_FADES,
  NO_PICTURES,
  NO_PLACES,
  type PictureOpacity,
  type PictureSource,
  sameDrawing,
  type SceneBlock,
} from "./spriteTypes.ts";
import { alignedX, lineLayout, startAligned } from "./lineLayout.ts";

/**
 * One block's drawing.
 */
export class BlockSprite {
  readonly container = new Container();
  readonly #card = new Graphics();
  readonly lift = new LiftSprite();
  /**
   * The mask showing only the part of the block inside the frames clipping it (#134), and where
   * it was drawn in the block's own place; null while the block shows whole.
   */
  #clip: { readonly mask: Graphics; readonly at: Rect; readonly degrees: number } | null = null;
  /**
   * The mask rounding the picture's corners while its place names a radius (ADR-0124), or null.
   */
  #pictureMask: Graphics | null = null;
  /**
   * The title's Text, made the first time the title is drawn as glyphs (#159): most blocks on a
   * large board are only ever seen far out or as bars, and a Text costs a canvas each.
   */
  #title: Text | null = null;
  readonly #theme: SceneTheme;
  readonly #lines = new Container();
  readonly #drawing: BlockDrawing;
  readonly #pictures: PictureSource;
  readonly #opacity: PictureOpacity;
  #block: SceneBlock;
  /**
   * What the drawing was last made from, so a block that only moved is moved, not redrawn.
   */
  #drawn: DrawnFrom | null = null;
  /**
   * The block's picture (a board link's preview), made the first time one is shown, with the
   * part of its texture it shows and where.
   */
  #picture: Sprite | null = null;
  #pictureShown: ShownPicture | null = null;
  /**
   * The block's other pictures (a table's row covers, #1411), one sprite each, made as they are
   * first shown and kept for the next draw, with what each shows and where.
   */
  readonly #extraPictures: Sprite[] = [];
  readonly #extraShown: (ShownPicture | null)[] = [];
  /**
   * The lines of the text as last laid out, null when no lines are drawn.
   */
  #layout: LineLayout | null = null;
  /**
   * How far below each line's top its Text is placed: the share of the leading that sits above
   * the glyphs of half-leading lines (lineBox.ts, #1419), 0 for the rest.
   */
  #glyphDrop = 0;
  /**
   * The Text objects of each built line. The built lines are one run, `#from` to `#to`,
   * empty when `#to` is below `#from`.
   */
  readonly #built = new Map<number, readonly Container[]>();
  #from = 0;
  #to = -1;
  /**
   * The form the scene last picked for the block and how its text was drawn (levelOfDetail.ts),
   * which the next pick steps down from only below STEP_DOWN of a threshold; and the drawing it
   * was last drawn with, which the scene compares to see a form change.
   */
  form: BlockForm | undefined = undefined;
  textForm: TextForm | undefined = undefined;
  drawnForm: object | null = null;
  /**
   * The text look last read, and what it was read for, so the scene can ask the size of the text
   * every zoom without reading it again (`bodySize`).
   */
  #look:
    | { readonly block: SceneBlock; readonly theme: SceneTheme; readonly look: TextLook }
    | null = null;

  /**
   * A sprite for `block`, drawn by its kind's drawing, resolved once by the scene, its pictures
   * read from `pictures`.
   */
  constructor(
    block: SceneBlock,
    drawing: BlockDrawing,
    theme: SceneTheme,
    pictures: PictureSource = NO_PICTURES,
    opacity: PictureOpacity = NO_FADES,
  ) {
    this.#block = block;
    this.#drawing = drawing;
    this.#pictures = pictures;
    this.#opacity = opacity;
    this.#theme = theme;
    this.container.addChild(this.#card, this.#lines);
  }

  /**
   * The title's Text, made and put between the shape (and its picture) and the lines the first
   * time it is asked for.
   */
  #titleText(): Text {
    if (this.#title !== null) return this.#title;
    const title = new Text({
      text: "",
      style: { fontFamily: this.#theme.fontCanvas, fontSize: 15, fontWeight: "600" },
    });
    this.container.addChildAt(title, this.container.getChildIndex(this.#lines));
    this.#title = title;
    return title;
  }

  get block(): SceneBlock {
    return this.#block;
  }

  /**
   * The drawing the sprite draws with.
   */
  get drawing(): BlockDrawing {
    return this.#drawing;
  }

  /**
   * Whether drawing `block` would change the drawing, beyond moving it.
   */
  changes(
    block: SceneBlock,
    results: readonly LineResult[],
    theme: SceneTheme,
    showText: boolean,
    far = false,
    bars = false,
  ): boolean {
    const next = { block, results, theme, showText, far, bars };
    return this.#drawn === null || !sameDrawing(this.#drawn, next);
  }

  /**
   * The size of the block's text in board units, its body's or else its title's, or 0 when it
   * draws neither: what the scene reads to choose between glyphs and bars.
   */
  bodySize(block: SceneBlock, theme: SceneTheme): number {
    const look = this.#textLook(block, theme);
    return look.fitted?.fit.fontSize ?? look.body?.fontSize ?? look.title?.fontSize ?? 0;
  }

  /**
   * The kind's text look for the block, read once for each block and theme.
   */
  #textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    const kept = this.#look;
    if (kept !== null && kept.block === block && kept.theme === theme) return kept.look;
    const look = this.#drawing.textLook(block, theme);
    this.#look = { block, theme, look };
    return look;
  }

  /**
   * Draws the block as it now is. A block that only moved since it was last drawn is moved
   * without redrawing, so dragging never rebuilds its text (which costs a texture per line). With
   * `folding`, a card changing height (#771) is a collapsed one drawn `block.h` high, its body
   * out of the way until it lands.
   */
  draw(
    block: SceneBlock,
    results: readonly LineResult[],
    theme: SceneTheme,
    showText: boolean,
    far = false,
    bars = false,
    folding = false,
  ): void {
    this.#block = block;
    // A card changing height (#771) is a collapsed one drawn at the height it is at, `block.h`.
    const height = block.collapsed && !folding ? collapsedHeight(block.h) : block.h;
    this.#place(block, height);
    const from: DrawnFrom = { block, results, theme, showText, far, bars };
    const shown = drawable(block, height);
    // The picture is checked even when nothing else changed: its texture may have arrived.
    this.#showPicture(shown && !far ? this.#drawing.picture?.(block, height, theme) ?? null : null);
    this.#showPictures(
      shown && !far ? this.#drawing.pictures?.(block, height) ?? NO_PLACES : NO_PLACES,
    );
    if (this.#drawn !== null && sameDrawing(this.#drawn, from)) return;
    this.#drawn = from;
    this.#card.clear();
    if (shown) drawShapeWithSkeleton(this.#drawing, this.#card, block, height, theme, far);
    this.lift.cast(this.container, this.#drawing, block, theme, shown && !far, height);
    if (this.#title !== null) this.#title.visible = showText && shown;
    this.#lines.visible = showText && shown && !block.collapsed;
    // The lines are built again from nothing, by `drawLines`, a few each frame.
    this.#clearLines();
    if (showText && shown) {
      this.#drawText(block, results, this.#textLook(block, theme), theme);
    } else if (bars && shown && !far) {
      this.#drawBars(block, results, this.#textLook(block, theme), theme);
    }
  }

  /**
   * The title and the lines that fit as bars, one a line, in the text's color at BAR_ALPHA of its
   * opacity, as long as the line's text would be and never past its room: text too small on
   * screen to read, drawn in the shape's own Graphics, with no texture.
   */
  #drawBars(
    block: SceneBlock,
    results: readonly LineResult[],
    look: TextLook,
    theme: SceneTheme,
  ): void {
    const card = this.#card;
    // The title's bar, as long as its text would be and no wider than the card's room.
    const title = look.title;
    if (title !== null && title.text !== "") {
      const room = Math.max(0, block.w - title.x * 2);
      const length = Math.min(room, title.text.length * title.fontSize * BAR_CHARACTER);
      const x = alignedX(title.align, title.x, block.w) - length * ANCHOR[title.align];
      card.rect(x, title.y + title.fontSize * 0.25, length, title.fontSize * 0.6)
        .fill({ color: title.fill, alpha: title.alpha * BAR_ALPHA });
    }
    const layout = look.body === null || block.collapsed
      ? null
      : this.#layoutOf(block, results, look, look.body, theme);
    if (layout === null) return;
    // A bar a line that holds text, placed by the body's alignment, all filled at once.
    const { body, lineHeight } = layout;
    const room = Math.max(0, layout.width - layout.inset * 2);
    const count = Math.min(layout.lines.count, ALL_LINES_UP_TO);
    let drawn = 0;
    for (let index = 0; index < count; index++) {
      const text = layout.lines.line(index)?.text ?? "";
      if (text.trim() === "") continue;
      const length = Math.min(room, text.length * body.fontSize * BAR_CHARACTER);
      const x = layout.left + alignedX(body.align, layout.inset, layout.width) -
        length * ANCHOR[body.align];
      card.rect(x, layout.top + index * lineHeight + lineHeight * 0.3, length, lineHeight * 0.4);
      drawn++;
    }
    if (drawn > 0) card.fill({ color: body.color, alpha: body.alpha * BAR_ALPHA });
  }

  /**
   * The title, and the lines that fit laid out but not yet built: `drawLines` builds them.
   */
  #drawText(
    block: SceneBlock,
    results: readonly LineResult[],
    look: TextLook,
    theme: SceneTheme,
  ): void {
    const title = look.title;
    if (title === null || title.text === "") {
      if (this.#title !== null) this.#title.text = "";
    } else {
      const text = this.#titleText();
      text.visible = true;
      text.text = title.text;
      const style = text.style;
      style.fill = title.fill;
      style.fontFamily = title.fontFamily;
      style.fontSize = title.fontSize;
      style.fontWeight = title.fontWeight ?? "600";
      text.alpha = title.alpha;
      text.anchor.set(ANCHOR[title.align], 0);
      text.position.set(alignedX(title.align, title.x, block.w), title.y);
    }
    const body = look.body;
    if (body === null || block.collapsed) return;
    const layout = this.#layoutOf(block, results, look, body, theme);
    this.#layout = layout;
    this.#glyphDrop = layout.halfLeading === true
      ? glyphDrop(layout.lineHeight, body.fontSize, pixiFontBox(body.fontFamily, body.fontSize))
      : 0;
  }

  /**
   * Where the lines of the body go: a shape's in its outline's text box (#53), the rest in the
   * block itself, fitted (a sticky), free (a text block) or as a card's.
   */
  #layoutOf(
    block: SceneBlock,
    results: readonly LineResult[],
    look: TextLook,
    body: TextStyle,
    theme: SceneTheme,
  ): LineLayout {
    return lineLayout(block, results, look, body, theme);
  }

  /**
   * Builds the lines of the text in `window` (board y) not built yet, at most `budget` Pixi Text
   * objects, and lets go of the lines that left it. Answers how many Text objects it built: a frame
   * never builds more than its budget, so a note of any length draws over as many frames as it
   * needs instead of stalling one. A note of up to ALL_LINES_UP_TO lines keeps every line; a longer
   * one keeps only the lines in the window, so it never holds more lines than fit on the screen.
   */
  drawLines(window: LineWindow, budget: number): number {
    const layout = this.#layout;
    if (layout === null) return 0;
    const range = this.#range(layout, window);
    this.#keepOnly(range.first, range.last);
    if (this.#to < this.#from) {
      this.#from = range.first;
      this.#to = range.first - 1;
    }
    let built = 0;
    const limit = Number.isFinite(budget) ? budget : 0;
    // The built lines stay one run: they grow down to the window's end, then up to its start.
    while (this.#to < range.last) {
      const needs = this.#needs(layout, this.#to + 1);
      if (built + needs > limit) return built;
      built += this.#build(layout, ++this.#to);
    }
    while (this.#from > range.first) {
      const needs = this.#needs(layout, this.#from - 1);
      if (built + needs > limit) return built;
      built += this.#build(layout, --this.#from);
    }
    return built;
  }

  /**
   * Whether lines of the text in `window` are still to be built.
   */
  owesLines(window: LineWindow): boolean {
    const layout = this.#layout;
    if (layout === null) return false;
    const range = this.#range(layout, window);
    return range.first <= range.last && (this.#from !== range.first || this.#to !== range.last);
  }

  /**
   * How many lines are built now, for tests and the scene's counts.
   */
  get builtLines(): number {
    return Math.max(0, this.#to - this.#from + 1);
  }

  /**
   * The lines to keep built for `window`: every line of a short text, and the lines whose rows
   * reach into the window for a long one. A window that is not a range of numbers holds none.
   */
  #range(layout: LineLayout, window: LineWindow): { first: number; last: number } {
    const count = layout.lines.count;
    if (count <= ALL_LINES_UP_TO) return { first: 0, last: count - 1 };
    if (!Number.isFinite(window.top) || !Number.isFinite(window.bottom)) {
      return { first: 0, last: -1 };
    }
    const top = this.#block.y + layout.top;
    const first = Math.max(0, Math.floor((window.top - top) / layout.lineHeight));
    const last = Math.min(count - 1, Math.ceil((window.bottom - top) / layout.lineHeight) - 1);
    return { first, last };
  }

  /**
   * Lets go of the built lines outside `first` to `last`, so the rest stay one run.
   */
  #keepOnly(first: number, last: number): void {
    for (let index = this.#from; index <= this.#to && index < first; index++) this.#drop(index);
    for (let index = Math.max(this.#from, last + 1); index <= this.#to; index++) {
      this.#drop(index);
    }
    this.#from = Math.max(this.#from, first);
    this.#to = Math.min(this.#to, last);
  }

  /**
   * How many Text objects line `index` takes: one, and one more for its result.
   */
  #needs(layout: LineLayout, index: number): number {
    const line = layout.lines.line(index);
    if (line !== undefined && drawsRich(layout.rich, line.from, line.text.length)) {
      return richPartCount(layout.rich, line, layout.theme);
    }
    return line?.result === undefined ? 1 : 2;
  }

  /**
   * Builds line `index` with its result at the right; answers how many Text objects it made.
   */
  #build(layout: LineLayout, index: number): number {
    const line = layout.lines.line(index);
    if (line === undefined) return 0;
    const { theme, width } = layout;
    // By the body's alignment, a right to left line from the right; a note's sums in mono (#1875).
    const body = lineFace(startAligned(layout.body, line, layout.rich), line);
    const y = layout.top + index * layout.lineHeight + this.#glyphDrop;
    // A line a mark reaches into, or a list line, is drawn run by run (#170).
    if (layout.rich !== undefined && line.from !== undefined) {
      if (drawsRich(layout.rich, line.from, line.text.length)) {
        const x = layout.left + alignedX(body.align, layout.inset, width);
        const parts = richLineParts(
          layout.rich,
          { text: line.text, from: line.from, x, y },
          body,
          theme,
        );
        if (index >= layout.fadeFrom) {
          for (const part of parts) part.alpha *= CLIPPED_LINE_ALPHA;
        }
        for (const part of parts) this.#lines.addChild(part);
        this.#built.set(index, parts);
        return parts.length;
      }
    }
    const text = new Text({
      text: line.text,
      style: { fontFamily: body.fontFamily, fontSize: body.fontSize, fill: body.color },
    });
    text.alpha = index >= layout.fadeFrom ? body.alpha * CLIPPED_LINE_ALPHA : body.alpha;
    text.anchor.set(ANCHOR[body.align], 0);
    text.position.set(layout.left + alignedX(body.align, layout.inset, width), y);
    this.#lines.addChild(text);
    if (line.result === undefined) {
      this.#built.set(index, [text]);
      return 1;
    }
    // Its Solve result, in the canvas mono face at the card's right edge.
    const result = new Text({
      text: line.result.text,
      style: {
        fontFamily: theme.fontCanvasMono,
        fontSize: body.fontSize,
        // On a fill of its own a result takes the block's ink, as its card draws it (#130).
        fill: line.result.error ? theme.error : body.inked ? body.color : theme.result,
        fontWeight: "500",
      },
    });
    result.anchor.set(1, 0);
    result.position.set(layout.left + width - CARD_PADDING, y);
    this.#lines.addChild(result);
    this.#built.set(index, [text, result]);
    return 2;
  }

  /**
   * Lets go of line `index`'s Text objects.
   */
  #drop(index: number): void {
    for (const text of this.#built.get(index) ?? []) text.destroy();
    this.#built.delete(index);
  }

  /**
   * Lets go of every built line and the layout they were built from.
   */
  #clearLines(): void {
    for (const child of this.#lines.removeChildren()) child.destroy();
    this.#built.clear();
    this.#from = 0;
    this.#to = -1;
    this.#layout = null;
  }

  /**
   * Shows the picture `place` asks for, cropped to its shape and never stretched, or hides it
   * for none or while its texture is still to be painted. Nothing is made again while the
   * texture and the place stay the same.
   */
  #showPicture(place: PicturePlace | null): void {
    const texture = place === null
      ? null
      : place.preview !== undefined
      ? this.#pictures.texture(place.preview, this.#block.id)
      : this.#pictures.bitmap(place.bitmap);
    if (place === null || texture === null) {
      if (this.#picture !== null) this.#picture.visible = false;
      return;
    }
    const shown = this.#pictureShown;
    // A picture that has just arrived fades in over the placeholder it replaces (#160).
    const alpha = place.alpha * this.#opacity(this.#block.id);
    if (
      shown !== null && shown.texture === texture && shown.x === place.x && shown.y === place.y &&
      shown.w === place.w && shown.h === place.h && shown.alpha === alpha &&
      shown.flipX === place.flipX && shown.flipY === place.flipY &&
      shown.radius === cornerRadius(place) && samePart(shown.part, partOf(place))
    ) {
      if (this.#picture !== null) this.#picture.visible = true;
      return;
    }
    const picture = this.#pictureSprite();
    const part = partOf(place);
    const crop = shownFrame(part, texture.width, texture.height, place);
    const previous = picture.texture;
    picture.texture = new Texture({
      source: texture.source,
      frame: new Rectangle(crop.x, crop.y, crop.w, crop.h),
    });
    // The crop made for the last place goes; the painted texture it showed stays shared.
    if (previous !== Texture.EMPTY && previous !== Texture.WHITE) previous.destroy(false);
    picture.width = place.w;
    picture.height = place.h;
    mirrorPicture(picture, place);
    picture.alpha = alpha;
    picture.visible = true;
    this.#roundPicture(picture, place);
    this.#pictureShown = {
      texture,
      x: place.x,
      y: place.y,
      w: place.w,
      h: place.h,
      alpha,
      ...(place.flipX === true ? { flipX: true } : {}),
      ...(place.flipY === true ? { flipY: true } : {}),
      radius: cornerRadius(place),
      ...(part === undefined ? {} : { part }),
    };
  }

  /**
   * Shows the block's other pictures `places` asks for (a table's covers, #1411), each cut to its
   * place and never stretched, and hides the sprites past them; one whose texture is still to be
   * painted is skipped. A sprite showing the same texture in the same place is left as it is.
   */
  #showPictures(places: readonly PicturePlace[]): void {
    let used = 0;
    for (const place of places) {
      const texture = place.bitmap === undefined ? null : this.#pictures.bitmap(place.bitmap);
      if (texture === null) continue;
      this.#placePicture(used, texture, place);
      used++;
    }
    for (let at = used; at < this.#extraPictures.length; at++) {
      const sprite = this.#extraPictures[at];
      if (sprite !== undefined) sprite.visible = false;
    }
  }

  /**
   * Puts the `index`-th other picture's sprite at `place`, showing `texture` cut to fit it.
   */
  #placePicture(index: number, texture: Texture, place: PicturePlace): void {
    // Step 1: the sprite, made the first time this place is needed.
    let sprite = this.#extraPictures[index];
    if (sprite === undefined) {
      sprite = new Sprite(Texture.EMPTY);
      this.container.addChildAt(sprite, 1);
      this.#extraPictures.push(sprite);
      this.#extraShown.push(null);
    }
    sprite.visible = true;
    // Step 2: nothing is made again while the texture and the place stay the same.
    const alpha = place.alpha * this.#opacity(this.#block.id);
    const shown = this.#extraShown[index] ?? null;
    if (
      shown !== null && shown.texture === texture && shown.x === place.x &&
      shown.y === place.y && shown.w === place.w && shown.h === place.h && shown.alpha === alpha
    ) {
      return;
    }
    // Step 3: the texture cut to the place's shape, the last crop let go.
    const crop = cropToFit(texture.width, texture.height, place.w, place.h);
    const previous = sprite.texture;
    sprite.texture = new Texture({
      source: texture.source,
      frame: new Rectangle(crop.x, crop.y, crop.w, crop.h),
    });
    if (previous !== Texture.EMPTY && previous !== Texture.WHITE) previous.destroy(false);
    sprite.width = place.w;
    sprite.height = place.h;
    sprite.position.set(place.x, place.y);
    sprite.alpha = alpha;
    this.#extraShown[index] = {
      texture,
      x: place.x,
      y: place.y,
      w: place.w,
      h: place.h,
      alpha,
      radius: 0,
    };
  }

  /**
   * Rounds the picture's corners with a mask while its place names a radius (an image's corners,
   * ADR-0124); a square picture keeps no mask, so it costs nothing.
   */
  #roundPicture(picture: Sprite, place: PicturePlace): void {
    const radius = cornerRadius(place);
    const kept = this.#pictureMask;
    if (radius <= 0) {
      if (kept === null) return;
      picture.mask = null;
      kept.destroy();
      this.#pictureMask = null;
      return;
    }
    const mask = kept ?? new Graphics();
    if (kept === null) {
      this.container.addChild(mask);
      this.#pictureMask = mask;
    }
    mask.clear().roundRect(place.x, place.y, place.w, place.h, radius).fill({ color: 0xffffff });
    picture.mask = mask;
  }

  /**
   * The picture's sprite, made the first time, between the card's shape and its text.
   */
  #pictureSprite(): Sprite {
    if (this.#picture !== null) return this.#picture;
    const picture = new Sprite(Texture.EMPTY);
    this.container.addChildAt(picture, 1);
    this.#picture = picture;
    return picture;
  }

  /**
   * Puts the block where it is drawn: its top left corner at its place, or, turned (ADR-0104),
   * turned about its middle, which is where Pixi turns it from. Only the transform changes, so a
   * turn draws nothing again.
   */
  #place(block: SceneBlock, height: number): void {
    const container = this.container;
    const degrees = block.rotation;
    if (!turns(degrees)) {
      if (container.rotation !== 0) {
        container.rotation = 0;
        container.pivot.set(0, 0);
      }
      container.position.set(block.x, block.y);
      return;
    }
    const middle = { x: block.w / 2, y: height / 2 };
    container.pivot.set(middle.x, middle.y);
    container.position.set(block.x + middle.x, block.y + middle.y);
    container.rotation = (degrees * Math.PI) / 180;
  }

  /**
   * Shows only `clip` of the block, a rectangle on the board, or all of it for null (#134): a
   * mask drawn in the block's own place, `origin` its box on the board as it is drawn now, made the
   * first time it is clipped and taken away when it shows whole again, so a block wholly inside its
   * frames costs no mask. A turned block's mask is turned back about its middle, so it stays the
   * upright rectangle `clip` is (ADR-0104).
   */
  clipTo(
    clip: Rect | null,
    origin: { readonly x: number; readonly y: number; readonly w?: number; readonly h?: number },
    degrees = 0,
  ): void {
    const kept = this.#clip;
    if (clip === null) {
      if (kept === null) return;
      this.container.mask = null;
      kept.mask.destroy();
      this.#clip = null;
      return;
    }
    const at = { x: clip.x - origin.x, y: clip.y - origin.y, w: clip.w, h: clip.h };
    const turn = turns(degrees) ? degrees : 0;
    if (kept !== null && sameRect(kept.at, at) && kept.degrees === turn) return;
    const mask = kept?.mask ?? new Graphics();
    if (kept === null) {
      this.container.addChild(mask);
      this.container.mask = mask;
    }
    mask.clear();
    mask.rect(at.x, at.y, Math.max(0, at.w), Math.max(0, at.h)).fill(0xffffff);
    const middle = { x: (origin.w ?? 0) / 2, y: (origin.h ?? 0) / 2 };
    mask.pivot.set(turn === 0 ? 0 : middle.x, turn === 0 ? 0 : middle.y);
    mask.position.set(turn === 0 ? 0 : middle.x, turn === 0 ? 0 : middle.y);
    mask.rotation = (-turn * Math.PI) / 180;
    this.#clip = { mask, at, degrees: turn };
  }

  destroy(): void {
    const crop = this.#picture?.texture;
    if (crop !== undefined && crop !== Texture.EMPTY) crop.destroy(false);
    for (const sprite of this.#extraPictures) {
      if (sprite.texture !== Texture.EMPTY) sprite.texture.destroy(false);
    }
    this.container.destroy({ children: true });
  }
}

/**
 * Sets the picture's scale and position so it fills `place`, mirrored as the place says (ADR-0218):
 * a mirrored picture is scaled by -1 that way and drawn from its far edge.
 */
function mirrorPicture(picture: Sprite, place: PicturePlace): void {
  const flipX = place.flipX === true;
  const flipY = place.flipY === true;
  picture.scale.set(
    flipX ? -Math.abs(picture.scale.x) : Math.abs(picture.scale.x),
    flipY ? -Math.abs(picture.scale.y) : Math.abs(picture.scale.y),
  );
  picture.position.set(place.x + (flipX ? place.w : 0), place.y + (flipY ? place.h : 0));
}

/**
 * A picture as last shown: the painted texture and where it went.
 */
interface ShownPicture {
  readonly texture: Texture;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly alpha: number;
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  /**
   * The radius its corners are rounded to, 0 for square.
   */
  readonly radius: number;
  /**
   * The part of the picture it showed (an image's crop), left out for the whole picture.
   */
  readonly part?: PicturePart;
}

/**
 * Where a line or title is anchored across its text, by its alignment.
 */
export const ANCHOR = Object.freeze({ left: 0, center: 0.5, right: 1 });
