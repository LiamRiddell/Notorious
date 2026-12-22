/**
 * @module
 * The names drawn above blocks at one size on screen, a frame's name above all
 * (docs/architecture/canvas.md, Frame names): a layer of plain elements over the board and the
 * kit's cards, under the overlay, moved by the camera with one CSS transform and drawn in the
 * kit's `text-label` type from the page's design tokens, so a name follows the theme with
 * nothing drawn again. Each name is counter-scaled by the zoom, which the layer keeps in one CSS
 * variable, so a zoom changes one property and the browser keeps every name 24 pixels high. A
 * name is never wider than its block and ends in an ellipsis; the browser lays it out, right to
 * left text and all, and it is only ever text. The layer takes no pointer input: the scene hits
 * a name by its block's grip. The names of the frames selected or under the pointer are drawn in
 * the selection blue (`highlight`), which writes only the names whose highlight changed. A name
 * whose frame's corner is off the canvas is pinned to the frame's visible edge (namePin.ts,
 * #1116), written only when its pin changes.
 *
 * A label with an icon is a block header (design specification §3, `blockHeaders.ts`): the name
 * pill, 32 pixels high and 8 above the block, its icon then its title in the kit's `text-label`
 * class, hugging its content and never wider than the block; a block too narrow for its title
 * shows the chip, its icon alone. At most `MAXIMUM_HEADERS` are drawn at once, the highlighted
 * first. The pill's place is counter-scaled from the block's corner and never snapped to device
 * pixels, so it stays aligned with the blocks the GPU draws.
 *
 * ```mermaid
 * flowchart LR
 *   CULL["Scene cull: blocks on screen"] -->|"shownLabel per labeled block"| LIST["Drawn labels"]
 *   LIST -->|"show: add, change, remove"| LAYER["Name label layer"]
 *   CAMERA["Every frame: the camera"] -->|"move: one transform, one variable"| LAYER
 * ```
 */
import { type DrawnLabel, sameLabel } from "./drawnLabels.ts";
import {
  actionIndexAt,
  actionPillTransform,
  actionScreenRect,
  type DrawnAction,
  NO_ACTIONS,
} from "./headerActions.ts";
import type { Camera, Rect } from "./camera.ts";
import { type LiveStyle, liveStyle } from "./liveStyle.ts";
import { isPinned, type NamePin, pinName, samePin } from "./namePin.ts";
import { pinSlides, slideTransform } from "./pinSlide.ts";
import { headerStyle, labelColor, labelStyle, pinnedStyle, ZOOM_VARIABLE } from "./nameStyles.ts";
import { motionPolicy } from "@notorious/ui/motion";
import {
  ACTION_BUTTON_STYLE,
  ACTION_FOCUS_RING,
  ACTION_GLYPH_STYLE,
  ACTION_PILL_STYLE,
  FORCED_COLORS_OUTLINE,
  HEADER_ICON_STYLE,
  HEADER_STYLE,
  HEADER_SUMMARY_STYLE,
  HEADER_TITLE_STYLE,
  HOLDER_MARK_STYLE,
  LOCK_MARK_STYLE,
  maskedInk,
} from "./headerStyles.ts";
import {
  headerColors,
  type PillLook,
  pillRing,
  RESTING_LOOK,
  titleGround,
  type TitleTouch,
} from "./headerPillLook.ts";
import { headerIconMask } from "./blockHeaders.ts";
import { capHeaders } from "./headerCap.ts";
import { appear, leave } from "./headerFades.ts";

export { headerStyle, labelColor, labelStyle, pinnedStyle, ZOOM_VARIABLE } from "./nameStyles.ts";
export { ACTION_FOCUS_RING, maskedInk } from "./headerStyles.ts";
export { headerColors, type PillLook, type TitleTouch } from "./headerPillLook.ts";

/**
 * The canvas a layer pins its names inside: its size in screen pixels.
 */
export interface PinView {
  readonly width: number;
  readonly height: number;
}

/**
 * One name the layer keeps: its element, what it draws, and the pin it is drawn with (null at
 * its block's corner).
 */
interface KeptName<Label> {
  readonly element: Label;
  readonly drawn: DrawnLabel;
  pin: NamePin | null;
  /**
   * A header's icon and title elements, or null for a plain band, whose text is its own.
   */
  readonly parts: HeaderParts<Label> | null;
  /**
   * A header's action pill and its buttons, or null for a header with none or a band.
   */
  readonly actions: ActionParts<Label> | null;
}

/**
 * The action pill and its buttons, one a button of the drawn label's `actions`: each button's box,
 * which takes the focus ring, and the glyph inside it, a mask over its color.
 */
interface ActionParts<Label> {
  readonly pill: Label;
  readonly buttons: readonly Label[];
  readonly glyphs: readonly Label[];
}

/**
 * The two parts inside a header's pill.
 */
interface HeaderParts<Label> {
  readonly icon: Label;
  readonly title: Label;
  /**
   * The summary after the title, drawn only by a full header whose kind has one (§3.4).
   */
  readonly summary: Label;
  /**
   * The lock after a locked block's title and the mark of who holds the block, each made the first
   * time a header needs it and hidden when it does not.
   */
  lock: Label | null;
  holder: Label | null;
}

/**
 * What the page hears from a block header (design specification §3.4), part of the scene's
 * events: a kind's own header button was pressed, so the page runs its registered command through
 * its command runner, as a menu row's.
 */
export interface HeaderEvents {
  headerCommand?(name: string, input: unknown): void;
}

/**
 * A press on a header's button: the block, the button, and whether the block is folded now.
 */
export interface ActionHit {
  readonly id: string;
  readonly action: DrawnAction;
  readonly collapsed: boolean;
}

/**
 * The style every name shares: one line of the kit's label type, cut with an ellipsis.
 */
const NAME_STYLE: Readonly<Record<string, string>> = Object.freeze({
  position: "absolute",
  left: "0",
  top: "0",
  boxSizing: "border-box",
  transformOrigin: "0 100%",
  overflow: "hidden",
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
  unicodeBidi: "isolate",
  font: "500 var(--text-label-size, 14px) / var(--text-label-line, 20px) " +
    "var(--font-sans, system-ui, sans-serif)",
});

/**
 * The style of an element the layer writes: any field by name, the transform and the color
 * read back, and custom properties set by name.
 */
export interface LabelStyle {
  transform: string;
  color: string;
  setProperty(name: string, value: string): void;
}

/**
 * The parts of a page element the layer uses, so it draws on the page's own elements and on a
 * test's stand-ins alike. `Self` is the element type itself: a page's `HTMLElement`.
 */
export interface LabelElement<Self> {
  readonly ownerDocument: { createElement(tag: "div"): Self };
  /**
   * How wide the name's text is, and how wide its box: wider text is cut with an ellipsis. A
   * test's stand-in may leave them out, and its names are never cut.
   */
  readonly scrollWidth?: number;
  readonly clientWidth?: number;
  readonly style: LabelStyle;
  readonly dataset: Record<string, string | undefined>;
  textContent: string | null;
  /**
   * The web animations API's `animate`, which slides a pinned name; a test's stand-in may leave
   * it out, and the name then jumps.
   */
  animate?(
    keyframes: { transform?: string; opacity?: number; translate?: string }[],
    options: { duration: number; easing: string },
  ): unknown;
  setAttribute(name: string, value: string): void;
  appendChild(child: Self): unknown;
  insertBefore(child: Self, before: Self | null): unknown;
  remove(): void;
}

/**
 * How many frames a zoom must rest before the names are drawn again: about 70 ms, fewer than the
 * frames a camera must be still before a play or a person reads the board as settled.
 */
const FRAMES_STILL = 4;

/**
 * The layer of names over one board, on the page's elements unless a test gives its own.
 */
export class NameLabelLayer<Label extends LabelElement<Label> = HTMLElement> {
  readonly element: Label;
  readonly #root: Label;
  readonly #names = new Map<string, KeptName<Label>>();
  /**
   * The camera and canvas the names were last pinned for, or null before the scene says.
   */
  #view: { readonly camera: Camera; readonly size: PinView } | null = null;
  /**
   * The blocks whose names are drawn in the selection blue.
   */
  #highlighted: ReadonlySet<string> = new Set();
  /**
   * The highlighted blocks that are only under the pointer, not selected: they draw the hover
   * look, not the selection's.
   */
  #hovered: ReadonlySet<string> = new Set();
  /**
   * The one block whose pill the pointer touches, and how, or null.
   */
  #touch: { readonly id: string; readonly touch: TitleTouch } | null = null;
  /**
   * Whether the keyboard is on the board's stop, so the one selected block's pill has the ring.
   */
  #stopFocus = false;
  /**
   * The header button the pointer is over or pressing, or null.
   */
  #touchedAction:
    | { readonly id: string; readonly action: string; readonly pressed: boolean }
    | null = null;
  /**
   * The header button the keyboard is on (§3.4, Tab into the header's buttons), or null.
   */
  #focused: { readonly id: string; readonly action: string } | null = null;
  /**
   * The blocks a drag is moving, whose action pills stay hidden while it runs (§3.3), or null.
   */
  #moving: { has(id: string): boolean } | null = null;
  #transform = "";
  #zoom = Number.NaN;
  /**
   * The zoom the variable last held, which a zoom in progress leaves behind.
   */
  #variable = Number.NaN;
  /**
   * Whether a zoom has frozen the layer (it stays in the page), and the frames the zoom has rested since.
   */
  #frozen = false;
  #still = 0;
  /**
   * The names the scene last gave while the layer was frozen, drawn once it comes back.
   */
  #owed: readonly DrawnLabel[] | null = null;
  /**
   * The blocks the scene wanted names for while the layer was frozen, worked out once it is back.
   */
  #owedBlocks: ReadonlySet<string> | null = null;
  readonly #live: LiveStyle;

  /**
   * Adds the layer to `host`, over the board and its cards and before `before` (the overlay).
   */
  constructor(host: Label, before: Label | null = null) {
    const element = host.ownerDocument.createElement("div");
    element.setAttribute("aria-hidden", "true");
    Object.assign(element.style, {
      position: "absolute",
      inset: "0",
      overflow: "hidden",
      pointerEvents: "none",
      zIndex: "var(--z-local-raise)",
    });
    const root = host.ownerDocument.createElement("div");
    Object.assign(root.style, {
      position: "absolute",
      left: "0",
      top: "0",
      transformOrigin: "0 0",
    });
    element.appendChild(root);
    host.insertBefore(element, before);
    this.element = element;
    this.#root = root;
    // The camera moves every name by a stylesheet rule, never the root's own style (#159).
    this.#live = liveStyle(root);
  }

  /**
   * Moves every name with the camera: one transform, and the zoom's variable when it changed.
   * Given the canvas's size, it also pins the names whose frame corner is off screen to the
   * frame's visible edge (#1116), writing only the names whose pin changed. Answers whether the
   * layer is out of the page for a zoom, which the scene draws on until it is back; `keep` (a
   * name is being edited, whose header must not hide, design specification 3.8) keeps it drawn.
   */
  move(camera: Camera, size?: PinView, keep = false): boolean {
    const { x, y, zoom } = camera;
    if (![x, y, zoom].every(Number.isFinite) || zoom <= 0) return this.#frozen;
    const zooming = Number.isFinite(this.#zoom) && zoom !== this.#zoom;
    this.#pinTo(camera, size);
    const transform = `translate(${-x * zoom}px, ${-y * zoom}px) scale(${zoom})`;
    if (transform !== this.#transform) {
      this.#transform = transform;
      this.#live.style.setProperty("transform", transform);
    }
    if (zoom !== this.#zoom) {
      this.#zoom = zoom;
      // While the zoom changes the variable stays, so no name is styled again (#2546): the
      // root's transform scales every name with the board until the zoom rests. A name being
      // edited keeps the variable moving, so its header holds its size.
      if (!zooming || keep || !Number.isFinite(this.#variable)) this.#writeVariable(zoom);
    }
    return this.#freezeWhileZooming(zooming && !keep, keep);
  }

  /**
   * Writes the zoom's variable, which every name's size and counter-scale read.
   */
  #writeVariable(zoom: number): void {
    this.#variable = zoom;
    this.#live.style.setProperty(ZOOM_VARIABLE, String(zoom));
  }

  /**
   * Freezes the layer while the zoom changes and for `FRAMES_STILL` frames after (#2546, which
   * supersedes the hiding of #1730): the layer stays in the page and moves with the camera's one
   * transform, but its zoom variable is left and the names it is given wait, so no name is
   * restyled or laid out again each frame of a zoom (a few hundred of them held a thousand block
   * board to about 35 frames a second). The names scale with the board meanwhile, and once the
   * zoom has rested the variable is written once and the owed names are drawn. True while frozen,
   * so the scene draws on until the layer is back.
   */
  #freezeWhileZooming(zooming: boolean, keep: boolean): boolean {
    if (keep && this.#frozen) this.#still = FRAMES_STILL;
    if (zooming) {
      this.#still = 0;
      this.#frozen = true;
      return true;
    }
    if (!this.#frozen) return false;
    this.#still += 1;
    if (this.#still < FRAMES_STILL) return true;
    this.#frozen = false;
    if (this.#variable !== this.#zoom) this.#writeVariable(this.#zoom);
    this.#drawOwed();
    return false;
  }

  /**
   * Draws exactly `labels`: a name that is new is added, one that changed is drawn again, and
   * one not in the list is taken away.
   */
  show(labels: readonly DrawnLabel[]): void {
    // A layer out of the page for a zoom draws nothing: the names it is given wait, and the last
    // ones are drawn as it comes back, so a zoom restyles no header (#1724).
    if (this.#frozen) {
      this.#owed = labels;
      return;
    }
    const kept = new Set<string>();
    for (const label of this.capped(labels)) {
      kept.add(label.id);
      const entry = this.#names.get(label.id);
      if (entry !== undefined && sameLabel(entry.drawn, label)) continue;
      // A name that turns from a band into a header, or back, is made again.
      const fits = entry !== undefined && (entry.parts === null) === (label.form === "band") &&
        (entry.actions?.buttons.length ?? 0) === label.actions.length;
      if (entry !== undefined && !fits) {
        entry.element.remove();
        entry.actions?.pill.remove();
      }
      const made = fits ? entry : this.#add(label);
      const look = this.#lookOf(label.id);
      Object.assign(made.element.style, labelStyle(label, look));
      this.#write(made, label, look);
      const entered: KeptName<Label> = { ...made, drawn: label, pin: null };
      this.#names.set(label.id, entered);
      this.#pin(entered, false);
    }
    for (const [id, entry] of this.#names) {
      if (kept.has(id)) continue;
      entry.actions?.pill.remove();
      entry.element.remove();
      this.#names.delete(id);
    }
  }

  /**
   * Whether the layer is out of the page for a zoom, so the scene need not work the names out:
   * `visible`, the blocks they are for, is kept to work them out once the layer is back (#1724).
   */
  deferNames(visible: ReadonlySet<string>): boolean {
    if (this.#frozen) this.#owedBlocks = visible;
    return this.#frozen;
  }

  /**
   * The blocks to work the names out for now that the layer is back: one set, once, or none. The
   * names then drawn are the ones that waited in `show`, if any, then these.
   */
  takeOwed(): readonly ReadonlySet<string>[] {
    const owed = this.#owedBlocks;
    if (this.#frozen || owed === null) return [];
    this.#owedBlocks = null;
    return [owed];
  }

  /**
   * Draws the names that waited while the layer was frozen, as a pan swaps them: no header fades
   * on its own, since the layer comes back with one fade of its own (ADR-0503).
   */
  #drawOwed(): void {
    const owed = this.#owed;
    this.#owed = null;
    if (owed === null) return;
    this.show(owed);
  }

  /**
   * `labels` with at most `MAXIMUM_HEADERS` headers among them (§3.8, `capHeaders`): the hovered
   * block's first, then the selected blocks', then the others in the order given. The scene caps
   * before it resolves collisions, and the layer caps again so no caller can draw more.
   */
  capped(labels: readonly DrawnLabel[]): readonly DrawnLabel[] {
    return capHeaders(labels, this.#highlighted, this.#hovered);
  }

  /**
   * Writes a name's text, and a header's icon and colors, where they changed.
   */
  #write(
    made: Pick<KeptName<Label>, "element" | "parts" | "actions">,
    label: DrawnLabel,
    look: PillLook,
  ): void {
    const { element, parts } = made;
    if (parts === null) {
      if (element.textContent !== label.text) element.textContent = label.text;
      return;
    }
    if (parts.title.textContent !== label.text) parts.title.textContent = label.text;
    // The chip shows its icon alone: the title stays for the tooltip and is not drawn.
    parts.title.style.setProperty("display", label.form === "chip" ? "none" : "");
    // A full header with a summary shows it after the title, with the pill's gap before it.
    const summary = label.form === "full" ? label.summary : "";
    if (parts.summary.textContent !== summary) parts.summary.textContent = summary;
    parts.summary.style.setProperty("display", summary === "" ? "none" : "");
    // A mark is a letter in the icon's place, in the icon's color; otherwise the icon's mask.
    const mask = label.mark !== "" || label.icon === null ? null : headerIconMask(label.icon);
    if (parts.icon.textContent !== label.mark) parts.icon.textContent = label.mark;
    parts.icon.style.setProperty("mask-image", mask ?? "none");
    parts.icon.style.setProperty("display", mask === null && label.mark === "" ? "none" : "");
    this.#paintIcon(parts.icon, label, look);
    this.#writeMarks(made.element, parts, label);
    parts.title.style.setProperty("background-color", titleGround(look));
    this.#placeActions(made.actions, label, look.shown, false);
  }

  /**
   * Draws the lock and the holder's mark after a full header's title, or takes them away: a chip
   * has room for its icon alone (§3.3).
   */
  #writeMarks(element: Label, parts: HeaderParts<Label>, label: DrawnLabel): void {
    const full = label.form === "full";
    const locked = full && label.locked;
    if (locked && parts.lock === null) {
      parts.lock = this.#addMark(element, LOCK_MARK_STYLE, "lockMark");
    }
    parts.lock?.style.setProperty("display", locked ? "" : "none");
    if (locked) parts.lock?.style.setProperty("mask-image", headerIconMask("lock") ?? "none");
    const holder = full ? label.marks.holder : null;
    if (holder !== null && parts.holder === null) {
      parts.holder = this.#addMark(element, HOLDER_MARK_STYLE, "holderMark");
    }
    const mark = parts.holder;
    if (mark === null) return;
    mark.style.setProperty("display", holder === null ? "none" : "");
    if (holder === null) return;
    mark.dataset["holderName"] = holder.name;
    // An agent is the robot glyph in its color; a person is a disc in theirs holding their letter.
    const robot = holder.agent ? headerIconMask("bot") : null;
    mark.style.setProperty("mask-image", robot ?? "none");
    mark.style.setProperty("background-color", maskedInk(holder.color));
    mark.style.setProperty("color", "var(--card)");
    const letter = robot === null ? holder.letter : "";
    if (mark.textContent !== letter) mark.textContent = letter;
  }

  /**
   * A small part at the end of a header's pill, styled and tagged by the layer.
   */
  #addMark(element: Label, style: Readonly<Record<string, string>>, tag: string): Label {
    const part = this.#root.ownerDocument.createElement("div");
    Object.assign(part.style, style);
    part.dataset[tag] = "true";
    element.appendChild(part);
    return part;
  }

  /**
   * Colors a header's icon: its mask's ground, or a mark's letter, in the icon color.
   */
  #paintIcon(icon: Label, label: DrawnLabel, look: PillLook): void {
    const color = headerColors(label, look).iconColor;
    icon.style.setProperty(
      "background-color",
      label.mark === "" ? maskedInk(color) : "transparent",
    );
    icon.style.setProperty("color", maskedInk(color));
  }

  /**
   * Places a header's action pill above its block's end corner and shows it while the block is
   * highlighted and its header sits at its corner (a pinned header shows none), each button's
   * icon the way it points now.
   */
  #placeActions(
    actions: ActionParts<Label> | null,
    label: DrawnLabel,
    highlighted: boolean,
    pinned: boolean,
  ): void {
    if (actions === null) return;
    const shown = highlighted && !pinned && this.#moving?.has(label.id) !== true;
    this.#showPill(actions.pill, shown);
    if (!shown) return;
    actions.pill.style.setProperty("transform", actionPillTransform(label, ZOOM_VARIABLE));
    const focused = this.#focused?.id === label.id ? this.#focused.action : null;
    const touched = this.#touchedAction?.id === label.id ? this.#touchedAction : null;
    label.actions.forEach((action, index) => {
      const mask = headerIconMask(action.icon);
      actions.glyphs[index]?.style.setProperty("mask-image", mask ?? "none");
      // A button under the pointer takes `accent`, a pressed one `accent-pressed` and its glyph
      // `scale-pressed` (§3.3).
      const under = touched?.action === action.id ? touched : null;
      const ground = under === null
        ? "transparent"
        : under.pressed
        ? "var(--accent-pressed)"
        : "var(--accent)";
      actions.buttons[index]?.style.setProperty("background-color", ground);
      // The glyph shrinks only while motion is allowed.
      const shrunk = under?.pressed === true && !motionPolicy.reduced();
      const scale = shrunk ? "scale(var(--scale-pressed))" : "none";
      actions.glyphs[index]?.style.setProperty("transform", scale);
      const ring = action.id === focused ? ACTION_FOCUS_RING : "none";
      actions.buttons[index]?.style.setProperty("box-shadow", ring);
      // Forced colors drop shadows: a clear outline is drawn in the system's color there.
      const outline = action.id === focused ? FORCED_COLORS_OUTLINE : "none";
      actions.buttons[index]?.style.setProperty("outline", outline);
    });
  }

  /**
   * Shows or hides an action pill: it fades in from `space-1` toward the name pill and fades out
   * (§3.9), staying drawn until the fade ends unless it is shown again first.
   */
  #showPill(pill: Label, shown: boolean): void {
    const state = pill.dataset["shown"];
    if (shown) {
      pill.style.setProperty("display", "flex");
      if (state === "true") return;
      pill.dataset["shown"] = "true";
      appear(pill, true);
      return;
    }
    // Never shown, or already leaving: nothing to start, and a leave is not cut short.
    if (state !== "true") {
      if (state === undefined) pill.style.setProperty("display", "none");
      return;
    }
    pill.dataset["shown"] = "false";
    leave(pill, () => {
      if (pill.dataset["shown"] !== "true") pill.style.setProperty("display", "none");
    });
  }

  /**
   * Draws the one focus ring on button `action` of block `id`'s header, the keyboard's place in
   * it (§3.3, §3.4), or on none with null. Only the headers whose ring changed are written.
   */
  focusAction(id: string | null, action: string | null): void {
    const before = this.#focused;
    this.#focused = id === null || action === null ? null : { id, action };
    if (before?.id === this.#focused?.id && before?.action === this.#focused?.action) return;
    for (const touched of [before?.id, this.#focused?.id]) {
      const entry = touched === undefined ? undefined : this.#names.get(touched);
      if (entry === undefined) continue;
      const highlighted = this.#highlighted.has(entry.drawn.id);
      this.#placeActions(entry.actions, entry.drawn, highlighted, entry.pin !== null);
    }
  }

  /**
   * The buttons block `id`'s header offers, in the pill's order, drawn now or not; none for a
   * block with no header drawn.
   */
  actionsOf(id: string): readonly DrawnAction[] {
    return this.#names.get(id)?.drawn.actions ?? NO_ACTIONS;
  }

  /**
   * Where button `action` of block `id`'s header is on screen with `camera`, while its pill is
   * shown (the block highlighted and its header at its corner), or null.
   */
  actionRect(id: string, action: string, camera: Camera): Rect | null {
    const entry = this.#names.get(id);
    if (entry === undefined || entry.actions === null || entry.pin !== null) return null;
    if (!this.#highlighted.has(id)) return null;
    const index = entry.drawn.actions.findIndex((each) => each.id === action);
    return actionScreenRect(entry.drawn, index, camera, camera.zoom);
  }

  /**
   * Tells the layer which blocks a drag is moving, or null when none is: their action pills hide
   * until it ends (§3.3, Dragging the block). Only a drag starting or ending writes anything.
   */
  dragging(moving: { has(id: string): boolean } | null): void {
    const was = this.#moving !== null;
    this.#moving = moving;
    if (was === (moving !== null)) return;
    for (const { actions, drawn, pin } of this.#names.values()) {
      this.#placeActions(actions, drawn, this.#highlighted.has(drawn.id), pin !== null);
    }
  }

  /**
   * Remembers the camera and canvas to pin for, and pins every name again when either changed.
   */
  #pinTo(camera: Camera, size: PinView | undefined): void {
    if (size === undefined) return;
    const last = this.#view;
    const same = last !== null && last.camera.x === camera.x && last.camera.y === camera.y &&
      last.camera.zoom === camera.zoom && last.size.width === size.width &&
      last.size.height === size.height;
    if (same) return;
    this.#view = { camera, size };
    for (const entry of this.#names.values()) this.#pin(entry, true);
  }

  /**
   * Pins one name to its block's visible edge, or puts it back at the corner, writing only
   * when its pin changed. A camera's move (`slide`) that changes the name's place in one step
   * slides it there over `duration-fast`; a name drawn again is only placed.
   */
  #pin(entry: KeptName<Label>, slide: boolean): void {
    const view = this.#view;
    if (view === null) return;
    const { drawn } = entry;
    const found = pinName({
      rect: drawn.rect,
      camera: view.camera,
      viewport: view.size,
      band: drawn.band,
      minimum: 0,
      whole: true,
    });
    const pin = isPinned(found) ? found : null;
    if (samePin(entry.pin, pin)) return;
    // The name at its new place, in the look its block has now.
    const look = this.#lookOf(drawn.id);
    const style = pin === null
      ? labelStyle(drawn, look)
      : pinnedStyle(drawn, pin, view.camera.zoom);
    const from = entry.element.style.transform;
    Object.assign(entry.element.style, style);
    // A step that moves the name far, or begins or ends the pin, slides; a pan's step follows.
    if (slide && pinSlides(entry.pin, pin)) {
      slideTransform(entry.element, from, style["transform"] ?? "");
    }
    entry.pin = pin;
    this.#placeActions(entry.actions, drawn, look.shown, pin !== null);
  }

  /**
   * Draws exactly the names of `ids` highlighted, now and as they are drawn later, and every
   * other name in its own color. `hovered` are the ids that are only under the pointer: they take
   * the hover look (§3.3), the others the selection's. Only names whose look changed are written.
   */
  highlight(ids: ReadonlySet<string>, hovered: ReadonlySet<string> = new Set()): void {
    const before = { shown: this.#highlighted, hovered: this.#hovered, only: this.#only() };
    this.#highlighted = new Set(ids);
    this.#hovered = new Set([...hovered].filter((id) => ids.has(id)));
    const changed = new Set<string>([before.only ?? "", this.#only() ?? ""]);
    for (const id of [...before.shown, ...ids]) {
      if (
        before.shown.has(id) !== ids.has(id) || before.hovered.has(id) !== this.#hovered.has(id)
      ) {
        changed.add(id);
      }
    }
    for (const id of changed) this.#recolor(id);
  }

  /**
   * The blocks whose names are highlighted now.
   */
  highlighted(): ReadonlySet<string> {
    return this.#highlighted;
  }

  /**
   * Tells the layer how the pointer touches block `id`'s name pill (§3.3): over it, pressed on it,
   * or not at all (`id` null). Only the two pills whose touch changed are written.
   */
  touchTitle(id: string | null, touch: TitleTouch = "none"): void {
    const before = this.#touch;
    const next = id === null || touch === "none" ? null : { id, touch };
    if (before?.id === next?.id && before?.touch === next?.touch) return;
    this.#touch = next;
    for (const touched of new Set([before?.id, next?.id])) {
      if (touched !== undefined) this.#recolor(touched);
    }
  }

  /**
   * Tells the layer the keyboard is on the board's stop (or left it): while it is, the one
   * selected block's pill is drawn with the focus ring (§3.3, Focus visible).
   */
  focusStop(on: boolean): void {
    if (on === this.#stopFocus) return;
    this.#stopFocus = on;
    this.#recolor(this.#only() ?? "");
  }

  /**
   * The one selected block, the highlighted one that is not only hovered, or null with none or
   * several: the keyboard's block.
   */
  #only(): string | null {
    let only: string | null = null;
    for (const id of this.#highlighted) {
      if (this.#hovered.has(id)) continue;
      if (only !== null) return null;
      only = id;
    }
    return only;
  }

  /**
   * The look block `id`'s pill has now: shown, selected or hovered only, touched, and focused.
   */
  #lookOf(id: string): PillLook {
    const shown = this.#highlighted.has(id);
    if (!shown && this.#touch?.id !== id) return RESTING_LOOK;
    const hovered = shown && this.#hovered.has(id);
    const touch = this.#touch?.id === id ? this.#touch.touch : "none";
    const focused = this.#stopFocus && shown && !hovered && this.#only() === id;
    return { shown, selected: shown && !hovered, hovered, title: touch, focused };
  }

  /**
   * Writes one drawn name's color again, after its look changed.
   */
  #recolor(id: string): void {
    const entry = this.#names.get(id);
    if (entry === undefined) return;
    const look = this.#lookOf(id);
    if (entry.parts === null) {
      entry.element.style.color = labelColor(entry.drawn, look.shown);
      return;
    }
    Object.assign(
      entry.element.style,
      headerColors(entry.drawn, look).pill,
      pillRing(look, entry.drawn.marks),
    );
    this.#paintIcon(entry.parts.icon, entry.drawn, look);
    entry.parts.title.style.setProperty("background-color", titleGround(look));
    // The name pill makes room for the action pill, which shows only while highlighted.
    const pinned = entry.pin !== null;
    const room = headerStyle(entry.drawn, look)["maxWidth"] ?? "";
    if (!pinned) entry.element.style.setProperty("max-width", room);
    this.#placeActions(entry.actions, entry.drawn, look.shown, pinned);
  }

  /**
   * A new name's element in the layer: a band of text, or a header's pill holding its icon and
   * its title.
   */
  #add(label: DrawnLabel): Pick<KeptName<Label>, "element" | "parts" | "actions"> {
    const document = this.#root.ownerDocument;
    const element = document.createElement("div");
    element.dataset["nameOf"] = label.id;
    element.setAttribute("dir", "auto");
    this.#root.appendChild(element);
    if (label.form === "band") {
      Object.assign(element.style, NAME_STYLE);
      return { element, parts: null, actions: null };
    }
    // A header is the pill holding its icon and title; the lock and the holder's mark are made the
    // first time a block needs them (`#writeMarks`).
    Object.assign(element.style, HEADER_STYLE);
    element.dataset["blockHeader"] = "true";
    element.setAttribute("class", "text-label");
    const icon = document.createElement("div");
    Object.assign(icon.style, HEADER_ICON_STYLE);
    icon.dataset["headerIcon"] = "true";
    const title = document.createElement("div");
    Object.assign(title.style, HEADER_TITLE_STYLE);
    title.dataset["headerTitle"] = "true";
    // The summary slot, after the title and empty until a kind gives it words (§3.4).
    const summary = document.createElement("div");
    Object.assign(summary.style, HEADER_SUMMARY_STYLE);
    summary.setAttribute("class", "text-mono-small");
    summary.dataset["headerSummary"] = "true";
    summary.style.setProperty("display", "none");
    element.appendChild(icon);
    element.appendChild(title);
    element.appendChild(summary);
    return {
      element,
      parts: { icon, title, summary, lock: null, holder: null },
      actions: this.#addActions(label),
    };
  }

  /**
   * A header's action pill, hidden until its block is highlighted, with one button a kind of
   * `label.actions`; null for a header with none.
   */
  #addActions(label: DrawnLabel): ActionParts<Label> | null {
    if (label.actions.length === 0) return null;
    const document = this.#root.ownerDocument;
    const pill = document.createElement("div");
    Object.assign(pill.style, ACTION_PILL_STYLE);
    pill.dataset["headerActions"] = label.id;
    const glyphs: Label[] = [];
    const buttons = label.actions.map((action) => {
      const button = document.createElement("div");
      Object.assign(button.style, ACTION_BUTTON_STYLE);
      button.dataset["headerAction"] = action.id;
      const glyph = document.createElement("div");
      Object.assign(glyph.style, ACTION_GLYPH_STYLE);
      button.appendChild(glyph);
      glyphs.push(glyph);
      pill.appendChild(button);
      return button;
    });
    this.#root.appendChild(pill);
    return { pill, buttons, glyphs };
  }

  /**
   * The header button shown under screen point `screen` with `camera`, its block and whether
   * that block is folded now, or undefined: only a highlighted block's header shows its buttons.
   */
  actionAtScreen(
    screen: { readonly x: number; readonly y: number },
    camera: Camera,
  ): ActionHit | undefined {
    const { x, y, zoom } = camera;
    return this.actionAt({ x: x + screen.x / zoom, y: y + screen.y / zoom }, zoom);
  }

  /**
   * The header button shown under board point `point` at `zoom`, as `actionAtScreen` finds it.
   */
  actionAt(point: { readonly x: number; readonly y: number }, zoom: number): ActionHit | undefined {
    if (this.#frozen) return undefined;
    for (const id of this.#highlighted) {
      const entry = this.#names.get(id);
      if (entry === undefined || entry.actions === null || entry.pin !== null) continue;
      const action = entry.drawn.actions[actionIndexAt(entry.drawn, point, zoom)];
      if (action !== undefined) return { id, action, collapsed: entry.drawn.collapsed };
    }
    return undefined;
  }

  /**
   * The block whose drawn name holds board point `point` at `zoom`, the last drawn when names
   * overlap (the one drawn on top), or undefined over no name. A name's band is its height on
   * screen above its block's top edge, as wide as the block.
   */
  nameAt(point: { readonly x: number; readonly y: number }, zoom: number): string | undefined {
    if (this.#frozen || !Number.isFinite(zoom) || zoom <= 0) return undefined;
    let found: string | undefined;
    for (const [id, { drawn }] of this.#names) {
      const { rect, band } = drawn;
      const top = rect.y - band / zoom;
      const over = point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= top &&
        point.y <= rect.y;
      if (over) found = id;
    }
    return found;
  }

  /**
   * The block whose name is pinned to its frame's visible edge (#1116) and holds board point
   * `point` at `zoom`, or undefined. A name at its corner is taken by its block's grip; a pinned
   * name has left the grip's band, so the layer answers for it.
   */
  pinnedNameAt(
    point: { readonly x: number; readonly y: number },
    zoom: number,
  ): string | undefined {
    if (this.#frozen || !Number.isFinite(zoom) || zoom <= 0) return undefined;
    let found: string | undefined;
    for (const [id, { drawn, pin }] of this.#names) {
      if (pin === null) continue;
      const left = drawn.rect.x + pin.dx / zoom;
      const bottom = drawn.rect.y + pin.dy / zoom;
      const over = point.x >= left && point.x <= left + pin.width / zoom &&
        point.y >= bottom - drawn.band / zoom && point.y <= bottom;
      if (over) found = id;
    }
    return found;
  }

  /**
   * The block whose name pill holds board point `point` at `zoom`: a header's pill is as wide as
   * it is drawn (its element's width, read only for the one name the pointer is in the band of),
   * a plain band as wide as its block; a pinned name is found where it is pinned.
   */
  titleAt(point: { readonly x: number; readonly y: number }, zoom: number): string | undefined {
    const pinned = this.pinnedNameAt(point, zoom);
    const id = pinned ?? this.nameAt(point, zoom);
    const entry = id === undefined ? undefined : this.#names.get(id);
    if (entry === undefined || entry.parts === null) return id;
    if (pinned === undefined && entry.pin !== null) return undefined;
    const width = entry.element.clientWidth;
    if (width === undefined) return id;
    const left = entry.drawn.rect.x + (entry.pin?.dx ?? 0) / zoom;
    return point.x <= left + width / zoom ? id : undefined;
  }

  /**
   * Tells the layer the pointer is over, or pressing, button `action` of block `id`'s header (or
   * none with nulls). Only the two headers whose button changed are written.
   */
  touchAction(id: string | null, action: string | null, pressed = false): void {
    const before = this.#touchedAction;
    const next = id === null || action === null ? null : { id, action, pressed };
    if (
      before?.id === next?.id && before?.action === next?.action &&
      before?.pressed === next?.pressed
    ) return;
    this.#touchedAction = next;
    for (const touched of new Set([before?.id, next?.id])) {
      const entry = touched === undefined ? undefined : this.#names.get(touched);
      if (entry === undefined) continue;
      this.#placeActions(
        entry.actions,
        entry.drawn,
        this.#highlighted.has(entry.drawn.id),
        entry.pin !== null,
      );
    }
  }

  /**
   * The whole name of block `id` when its drawn name is cut short with an ellipsis (#115), for
   * a tooltip; null when it is drawn whole, or not drawn.
   */
  cutName(id: string): string | null {
    const entry = this.#names.get(id);
    if (entry === undefined) return null;
    // A chip draws no title, so its name is always cut short.
    if (entry.drawn.form === "chip") return entry.drawn.text;
    const { scrollWidth, clientWidth } = entry.parts?.title ?? entry.element;
    if (scrollWidth === undefined || clientWidth === undefined) return null;
    return scrollWidth > clientWidth ? entry.drawn.text : null;
  }

  /**
   * The names drawn now, by block, as the layer last drew them.
   */
  drawn(): ReadonlyMap<string, DrawnLabel> {
    return new Map([...this.#names].map(([id, entry]) => [id, entry.drawn]));
  }

  /**
   * Takes the layer off the page.
   */
  destroy(): void {
    this.#owed = null;
    this.#owedBlocks = null;
    this.#names.clear();
    this.#live.release();
    this.element.remove();
  }
}
