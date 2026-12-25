import type * as React from 'react';

// ---- 00-core ----
/** An icon size: a name from the `icon-*` tokens. */
export type IconSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

/**
 * Props every kit component takes so it can fill a parent's node prop (SPEC.md section 4, Slots):
 * `slot="actions"` on a child makes that child the parent's `actions`, when the parent reads a
 * node prop of that name and was not given it. A kebab-case name reads as camelCase
 * (`footer-start` is `footerStart`); a name the parent does not read, or one Object.prototype owns
 * (`constructor`, `__proto__`), leaves the child an ordinary child.
 */
export interface NuiSlotted {
  slot?: string;
}

/**
 * The base every kit component's props extend (SPEC.md section 7, Class passthrough): `slot` and
 * the classes a caller adds to the component's root. React's `className` and the canvas's `class`
 * attribute are both read, in that order, and merged onto the root after the kit's own classes,
 * which keep their place: a name the kit already has, or one given twice, is kept once. Each is
 * split on whitespace; at most 64 names of up to 128 characters are kept, from the first 4,096
 * characters of each. A name holding markup or quote characters (`<`, `>`, `"`, `'`, a backtick, a
 * backslash, `=`), a control, a zero-width or bidi character, or a space that is not ASCII is
 * dropped whole, and so is one holding a character outside the Basic Multilingual Plane; prototype
 * words (`constructor`, `__proto__`) are ordinary names. A value that is
 * not text is ignored. Dialog puts the classes on its panel (inside the scrim), an open Select on
 * its trigger, a ToolbarButton with its tooltip open on its button. Slot draws its children in
 * place and has no root, so it takes neither.
 */
export interface NuiBaseProps extends NuiSlotted {
  /** Extra class names for the root, after the kit's own (React's attribute). */
  className?: string;
  /** Extra class names for the root, after `className` (the canvas's attribute, as written in markup). */
  class?: string;
}

export interface IconProps extends NuiBaseProps {
  /** A kit icon name (lower case with hyphens, such as `search`, `sticky-note`, `chevron-down`, `assistant`); `Nui.Icon.names()` lists them. `icons-material.json` maps each to one Material Symbol. A deprecated name (`Nui.Icon.deprecated()`: `claude`) draws the name it was renamed to. `ms:<symbol>` draws a Material Symbol added with `Nui.Icon.register`. Any other value draws a dashed square. */
  name?: IconName;
  /** `xs` 14, `sm` 16, `md` 18, `lg` 20 or `xl` 24 (the `icon-*` tokens). A number of px still works for older markup; it is drawn at that size, up to 512. Default `'md'`. */
  size?: IconSize | number;
  /** Draws the filled form, for selected and active states (the active sidebar item or tool, Home in the title bar while it is shown, a starred star). Open line glyphs such as `plus` and `x` look the same either way. `dot` and `stop` are always filled. Default `false`. */
  filled?: boolean;
  /** Makes the icon meaningful: `role="img"` with this name. Without it the icon is `aria-hidden`. */
  label?: string;
  /** Read when `label` is absent, with the same effect. */
  'aria-label'?: string;
  /** Inline style on the `<svg>`. */
  style?: React.CSSProperties;
}
/** A kit icon name, or `ms:<symbol>` for a Material Symbol added at run time with `Nui.Icon.register`. */
export type IconName = string | `ms:${string}`;

/** A Material Symbol's drawing for `Icon.register`: path data in Material's `0 -960 960 960` box, or the outline and the filled drawing. */
export type IconDrawing = string | { d: string; filled?: string };

/**
 * An icon prop as components take it (REVIEW-PASS.md section 3.1): a kit or `ms:` name; `false`,
 * `'none'` or `'false'` for no icon (and no gap); absent for the component's own default.
 */
export type IconProp = IconName | false | 'none' | 'false' | null | undefined;

export declare function Icon(props: IconProps): React.ReactElement;
export declare namespace Icon {
  /** Every kit icon name, sorted. Deprecated names and registered symbols are not listed. */
  function names(): string[];
  /** The deprecated names and the kit names they draw, as a copy: `{ claude: 'assistant' }`. */
  function deprecated(): Record<string, string>;
  /**
   * Adds Material Symbols the kit does not ship, drawn as `ms:<name>`. `drawings` maps a symbol's
   * own name (`rocket_launch`: a to z, 0 to 9 and `_`, at most 64 characters) to its drawing.
   * Path data must be path commands and numbers only, at most 20,000 characters; anything else
   * is skipped. Names live in a map of their own, so a registered name never replaces a kit name
   * and `__proto__` is an ordinary key there. The first drawing registered for a name wins; at
   * most 5,000 names are kept. Getters are never run. Returns how many names were added.
   */
  function register(drawings: Record<string, IconDrawing>): number;
  /**
   * Whether `name` draws a real glyph rather than the dashed placeholder: a kit name, a deprecated
   * name, or an `ms:` name registered in this bundle. Anything that is not a string is false, and so
   * are `__proto__`, `constructor` and an unregistered `ms:` name. A picker can use it to leave a
   * catalog symbol the app has not registered out of its grid.
   */
  function has(name: unknown): boolean;
}

export interface HighlightProps extends NuiBaseProps {
  /** The Solve expression to color. Takes precedence over `children`. */
  expr?: string;
  /** The expression, when `expr` is not given. */
  children?: string;
  /** Added after `nui-code` (from `NuiBaseProps`). Put the `text-mono` class here or on a parent: Highlight inherits its size. */
  className?: string;
  /** Inline style on the `<code>`. */
  style?: React.CSSProperties;
}
export declare function Highlight(props: HighlightProps): React.ReactElement;
export declare namespace Highlight {
  /** Splits an expression into `[category, text]` pieces that spell it back exactly. */
  function tokenize(expr: string): Array<[string, string]>;
}

export interface SlotProps {
  /** The parent's node prop this child fills: `actions`, `footer`, `footerStart` (or `footer-start`), `media`… A name the parent does not read, an empty name, and a name Object.prototype owns (`constructor`, `__proto__`, `toString`) fill nothing: the Slot then draws its children where it stands. */
  name: string;
  /** What the prop is given. Empty or whitespace children fill nothing (the prop keeps its default). Several Slots of one name join, in order. */
  children?: React.ReactNode;
}
/**
 * A child that fills one of its parent's node props, so markup can fill them: on a canvas,
 * `<x-import component-from-global-scope="Nui.Slot" name="actions">…</x-import>` inside a Page.
 * A parent that reads the name draws its children there; anywhere else it draws its children in
 * place. It draws no element of its own.
 */
export declare function Slot(props: SlotProps): React.ReactElement;
export declare namespace Slot {
  /** Marks a Slot from any copy of the bundle. */
  const nuiSlot: true;
}

/** What `Nui.utils.slots` returns. */
export interface NuiSlotsResult {
  /** Each name a child filled, with its node (several children of one name as one keyed list). No prototype. */
  slots: Record<string, React.ReactNode>;
  /** What is left: the children exactly as given when nothing was taken, one node when one is left, `undefined` when none is. */
  children: React.ReactNode;
  /** How many slot children were taken, empty ones included. */
  found: number;
}

/** A rect in viewport pixels, as `getBoundingClientRect` gives one. */
export interface NuiRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** What a popup is placed against: a DOM element, an element's id, a rect in viewport pixels (or its JSON, from markup), or a CSS anchor name (`--nui-switcher`), which Popover places with CSS anchor positioning instead. */
export type NuiAnchor = Element | string | NuiRect | { left: number; top: number; right: number; bottom: number };
/** What a rect anchor is measured from: `'parent'`, an element's id, or `'viewport'` (the default). */
export type NuiAnchorFrame = 'parent' | 'viewport' | (string & {});
/** Where an anchor is now, seen from an overlay (`Nui.utils.anchorFor`). */
export interface NuiAnchorFound {
  /** What the anchor prop names, as `anchorKind` reads it. */
  kind: 'element' | 'rect' | 'css' | 'id' | '';
  /** Its rect in viewport pixels, or `null` while it is not laid out (and for a CSS anchor name or nothing usable). */
  rect: NuiRect | null;
  /** The element anchored to (an element anchor, or the element with that id), or `null`. */
  element: Element | null;
  /** `true` while an id, an element or a rect inside a frame names nothing laid out (not mounted yet, gone, or drawn with no box), and on a server: the overlay then draws nothing. */
  pending: boolean;
}
/** Where a popup goes against its anchor: the side, then which edges line up. `bottom-start` is the default. In a right-to-left page every placement mirrors. */
export type NuiPlacement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end' | 'right-start' | 'left-start';
export interface NuiPlaceOptions {
  /** A right-to-left page: start is the anchor's right edge, and `right-start` opens to the left. Default `false`. */
  rtl?: boolean | 'true' | 'false';
  /** Between the anchor and the popup, in px. Default `space-2` (8). */
  offset?: number;
  /** Kept clear of the viewport's edges, in px. Default `space-2` (8). */
  margin?: number;
}
/** What `Nui.utils.place` returns: position fixed coordinates in viewport pixels. */
export interface NuiPlaced {
  left: number;
  top: number;
  /** Set when the popup was narrowed to fit; draw it at most this wide. */
  maxWidth: number | null;
  /** Set when the popup was shortened to fit; draw it at most this high and let it scroll. */
  maxHeight: number | null;
  /** Where it went, in the placement's own words after any flip (`top-start` for a `bottom-start` that flipped). Beside the anchor, `right-end` and `left-end` mean the bottoms line up. */
  placement: string;
  /** The side on screen: `bottom`, `top`, `left` or `right`. */
  side: 'bottom' | 'top' | 'left' | 'right';
  /** Which edges line up: `start` or `end`. */
  align: 'start' | 'end';
  /** Whether it went to the other side of the anchor. */
  flipped: boolean;
  /** Whether a viewport was known, so it was flipped and clamped. `false` in a server render. */
  clamped: boolean;
}

/** The platforms a shortcut can be shown for. Notorious ships on Windows first, so `'windows'` is every default. */
export type Platform = 'windows' | 'macos';

/** A shortcut as components take it: `'Ctrl K'`, `'Ctrl+K'`, `'Mod K'` or `['Ctrl', 'K']`. */
export type Shortcut = string | number | ReadonlyArray<string | number>;

/** The helpers every group uses, on `Nui.utils`. */
export interface NuiUtils {
  /** `React.createElement`. */
  h: typeof React.createElement;
  /** Joins the class names that are non-empty strings. */
  cx(...classes: unknown[]): string;
  /** A boolean from a boolean or from markup text (`"false"`, `"0"`, `"no"` and `"off"` are false). */
  bool(v: unknown, fallback?: boolean): boolean;
  /** Whether an agent is set up: `agents` read as a kit flag (padded or in capitals the same), and when it is absent or blank the deprecated `ai`, then `false`. Own properties only. The one rule SidePanel, BoardActions and PromptBox follow. */
  agents(props: unknown): boolean;
  /** A number from a number or from text (`"40"`, `"12px"`); anything else, a Symbol or an object included, is the fallback. Never throws. */
  num<F>(v: unknown, fallback: F): number | F;
  /** A list from an array, a JSON array string, `"a|b|c"` or `"a, b"`. */
  list(v: unknown): unknown[];
  /** The value when it is one of `allowed`, else the fallback (an enum guard: `"constructor"` is never a variant). */
  oneOf<T extends string, F>(v: unknown, allowed: readonly T[], fallback: F): T | F;
  /** An item from a string (`{ label, value }` of it) or an object (as given). */
  item(v: unknown): Record<string, unknown>;
  /** Text from a string, a finite number or a boolean; anything else is `''`. */
  text(v: unknown): string;
  /**
   * An icon prop read the same way by every group: `''` (no icon, and no gap) for `false`,
   * `'none'` and `'false'` (in any case); the trimmed name for any other non-empty string, cut
   * at 200 characters; and `fallback` (or `''`) when the value is absent, empty, whitespace,
   * `true` or not a string. The name is passed on to Icon, which draws its dashed square for a
   * name it does not know, so `'constructor'` reaches no lookup.
   */
  icon(v: unknown, fallback?: string): string;
  /** The eight tones: signal, amber, green, blue, violet, pink, red, neutral. */
  TONES: string[];
  /** `['windows', 'macos']`. */
  PLATFORMS: Platform[];
  /** The caps to draw for a shortcut: `keys('Ctrl K')` is `['Ctrl', 'K']`; `keys('Mod K', 'macos')` is `['⌘', 'K']`; `keys('win+up')` is `['Win', 'Up']`. A modifier is drawn once, and any word that is not a key is kept as written. Every component that shows a shortcut uses it. */
  keys(v: Shortcut | null | undefined, platform?: Platform): string[];
  /** The same shortcut as `aria-keyshortcuts` takes it (`'Control+K'`, `'Control+Plus'`, `'Meta+ArrowUp'`), or `''` when a part is not a key a person can press, so no attribute is set. */
  ariaKeys(v: Shortcut | null | undefined, platform?: Platform): string;
  /** A size or spacing token in px (`size('dot-gap')` is 20), from the build's copy of `tokens.json`, for layout JS computes; the fallback for any other name. */
  size<F = undefined>(name: string, fallback?: F): number | F;
  /**
   * Sorts children into the node props they fill (SPEC.md section 4, Slots): a `Nui.Slot` whose
   * `name` is in `names` gives its children; any element or component with `slot` set to a name in
   * `names` is itself the node. Display: contents wrappers (the canvas's) are looked through.
   * Names are read own-property only, and a name that is not a plain identifier or that
   * Object.prototype owns is never a slot. At most 64 names and 20,000 children are read. Never
   * throws.
   */
  slots(children: React.ReactNode, names: readonly string[]): NuiSlotsResult;
  /** `props` with each listed node prop that is absent (`undefined` or `null`) filled from its slot child and `children` replaced by what is left; the same object when no child is a slot. The explicit prop wins, and its slot child is set aside. */
  withSlots<P extends object>(props: P, names: readonly string[]): P;
  /** The element inside the canvas's `display: contents` wrappers (up to four), the child itself when it is not wrapped, or `null` for anything that is not an element. Ask this, never `child.type`, to know what a child is. */
  inner(child: unknown): React.ReactElement | null;
  /** `fn` applied to the element inside the wrappers, each wrapper kept around the result, so a component that adds props to its child (a Tooltip's `aria-describedby`, a Field's `id`) reaches it on a canvas. A child that is not an element comes back as it was. */
  mapInner<T>(child: T, fn: (el: React.ReactElement) => React.ReactNode): T | React.ReactNode;
  /** A slot name as the reader compares it (trimmed, kebab-case read as camelCase), or `''` when it can never be a slot. */
  slotName(v: unknown): string;
  /** The six placements, `bottom-start` first. */
  PLACEMENTS: NuiPlacement[];
  /**
   * Where a popup of `popup`'s size goes against `anchor` (a rect) in `viewport`: tried on the
   * placement's side, flipped to the other side when it does not fit there and the other side has
   * more room, capped to the room when neither holds it, lined up with the anchor's start or end
   * and clamped inside the viewport less `margin`. `null` when the anchor is not a finite rect;
   * a missing or non-finite viewport places without flipping or clamping (`clamped: false`).
   * Numbers are held within a million px.
   */
  place(anchor: unknown, popup: { width: number; height: number } | null | undefined, viewport: { width: number; height: number } | null | undefined, placement?: NuiPlacement | string, options?: NuiPlaceOptions): NuiPlaced | null;
  /** The inline style for a placed popup: `position: fixed`, its left and top, no margin and its caps; before a viewport is known, CSS `clamp()` keeps it inside the window less `space-2`. `null` for anything that is not a placement. */
  placeStyle(pos: NuiPlaced | null | undefined, popup?: { width: number; height: number }): React.CSSProperties | null;
  /** What an anchor prop names: `'element'`, `'rect'`, `'css'` (a CSS anchor name), `'id'` or `''`. */
  anchorKind(v: unknown): 'element' | 'rect' | 'css' | 'id' | '';
  /** The anchor's rect now: an element's box, the box of the element with that id in `doc` (the window's document by default), or the rect as given; `null` otherwise (a CSS anchor name, an id no element has, an element out of the document or drawn with no box, a server render). */
  anchorRect(v: unknown, doc?: Document | null): NuiRect | null;
  /** A rect from `{ x, y, width, height }`, `{ left, top, right, bottom }` or their JSON, or `null`. */
  rect(v: unknown): NuiRect | null;
  /** What a rect anchor is measured from: `'parent'`, an element's id, or `''` (the viewport) for absent, `'viewport'` and anything else. Never throws. */
  anchorFrame(v: unknown): '' | 'parent' | string;
  /** Where an anchor is now, seen from the overlay element `el` (ids are looked up in its document or shadow root; before it mounts, in the window's document): see `NuiAnchorFound`. Never throws. */
  anchorFor(anchor: unknown, el?: Element | null, frame?: unknown): NuiAnchorFound;
  /** Calls `onChange` at most once a frame whenever where the overlay `el` goes may have changed: the window resizes, anything scrolls, an element is added, removed or given a new id, class, style or layout attribute outside `el` in its root node (one MutationObserver), or `el`, the anchor or the frame changes size (one ResizeObserver, which follows a replaced anchor). `read()` returns the anchor and frame as they are now. Returns the function that stops all of it. */
  watchAnchor(el: Element, read: () => { anchor?: unknown; frame?: unknown }, onChange: () => void): () => void;
  /** A hook: a count that changes when the anchor of the overlay in `ref` is found, lost, moves or changes size, or the overlay or the window changes size, so the overlay renders and places itself again. Watches nothing while `active` is `false` or for a CSS anchor name. Cleaned up on unmount. */
  useAnchor(ref: { readonly current: Element | null }, anchor: unknown, frame?: unknown, active?: boolean): number;
  /** Shows an overlay that waits for its anchor (`data-anchor-state="pending"`) at once, from the layout effect that found it, so the focus it takes on open lands in it. Anything else is left alone. */
  anchorShown(el: unknown): void;
  /** The style of an overlay waiting for its anchor: fixed at 0, 0, hidden, taking no press. */
  readonly ANCHOR_PENDING: Readonly<React.CSSProperties>;
  /** The stem of a component's part ids (SPEC.md section 7, Part ids): its id as text, trimmed, 1 to 200 characters with no space, nothing that draws nothing or reorders text, no lone surrogate and no markup character (angle brackets, quotes, a backtick or a backslash); a finite number reads as its digits; anything else is `''`. Prototype words are ordinary stems. */
  partBase(id: unknown): string;
  /** A part's id, `<id>-<part>` (`partId('tb', 'menu')` is `'tb-menu'`), or `undefined` when the id is no stem or the part is not a lower-case word. */
  partId(id: unknown, part: string): string | undefined;
  /**
   * Inline editing (SPEC.md section 6): the part an `editing` prop names. `true` or `"true"` is
   * `defaultPart` (the component's main text); a part name is itself when it is a plain identifier
   * Object.prototype does not own (and, with `parts`, one of them); anything else is `''`
   * (nothing is being edited). Never throws.
   */
  editingPart(editing: unknown, defaultPart?: string, parts?: readonly string[] | null): string;
  /** Whether a key asks to start editing: F2 or Enter, with no modifier, outside an input method's composition. For a host whose row or item is the Tab stop. */
  editKey(e: unknown): boolean;
  /** What a key does inside an editing field: `'commit'` (Enter on a single line; Ctrl Enter or Cmd Enter in multiline text), `'cancel'` (Escape) or `''` (anything else, and every key during a composition). */
  editAction(e: unknown, multiline?: boolean): 'commit' | 'cancel' | '';
  /** Whether a key event belongs to an input method's composition (`isComposing`, or keyCode 229). */
  composing(e: unknown): boolean;
  /** The longest text a field keeps: a whole number from 1 to 100,000, else 500 for a single line and 20,000 for multiline. */
  editMax(v: unknown, multiline?: boolean): number;
  /** Text as it is committed: direction overrides removed, line breaks made `\n` (multiline) or spaces (one line, then trimmed), cut at `maxLength` without splitting a surrogate pair; `empty` when no visible character is left (the value is then `''`). Never throws. */
  editValue(v: unknown, opts?: { multiline?: boolean; maxLength?: unknown } | null): { value: string; empty: boolean };
  /** The InlineText props for one part of a component: `editing` while the component's `editing` names `part` (`true` names `defaultPart`), and `onCommit(value)`, `onCancel()` and `onEditRequest()` that call the component's `onCommit(part, value)`, `onCancel(part)` and `onEditRequest(part)`, left out when the component has no such handler. */
  editFor(props: unknown, part: string, defaultPart?: string): { editing: boolean; onCommit?: (value: string) => void; onCancel?: () => void; onEditRequest?: () => void };
  /**
   * Parts as children (SPEC.md section 7): the parts among `children`, in order, looked for
   * through the canvas's hosts (the x-import host, a `display: contents` element, an open branch,
   * a repeat, `dc-import`), four hosts deep round one part and 16 children of a host. `kindOf`
   * names an element's part, or returns `''` for anything else. `opts.scan` is a budget shared by
   * nested reads (2,000 elements by default); `opts.max` caps the parts kept; `opts.read`, when
   * given, reads each part as it is found and its result is the part's `value`. `rest` is the
   * children that are not parts and hold none (the children as given when `found` is 0); a host
   * that holds a part is read for parts only. A closed branch is not read. Never throws.
   */
  hostParts<V = unknown>(children: React.ReactNode, kindOf: (el: React.ReactElement) => string, opts?: NuiHostPartsOptions<V>): NuiHostPartsResult<V>;
  /** `node` drawn inside copies of the hosts a part sat in (outermost first, the outermost keyed `w<key>`), so the canvas keeps its handle on it; `node` itself with no hosts. */
  hostWrap(chain: readonly React.ReactElement[] | null | undefined, node: React.ReactNode, key: string | number): React.ReactNode;
  /** Keeps `chain` beside `obj` (never on it, so data cannot forge a wrapper) and returns `obj`. */
  tagWraps<T>(obj: T, chain: readonly React.ReactElement[] | null | undefined): T;
  /** The hosts kept beside `obj` by `tagWraps`, or `null`. */
  wrapsOf(obj: unknown): React.ReactElement[] | null;
  /** Keeps the class (`className` and `class` merged, as `cls` does) and style object a part was written with beside `obj`, and returns `obj`. Nothing is kept when the part has neither. */
  tagLook<T>(obj: T, props: unknown): T;
  /** The class and style kept beside `obj` by `tagLook`: `{ className: '', style: undefined }` when there is none. The parent merges them onto the part's root after the kit's own classes. */
  lookOf(obj: unknown): { className: string; style: React.CSSProperties | undefined };
  /** Passes the hosts (`tagWraps`) and the look (`tagLook`) kept beside `from` on to `to`, the object a reader rebuilds from it, and returns `to`. */
  carryPart<T>(to: T, from: unknown): T;
  /** The global an x-import names before the canvas mounts it (`'Nui.Menu.Item'`), trimmed, or `''` (absent, not text, or over 64 characters). */
  partGlobal(el: unknown): string;
  /** The text among a part's children, line breaks and indents collapsed: strings and finite numbers, four arrays deep. Elements are not read. */
  partText(children: unknown): string;
  /** Whether a value is an element React can draw (a known kind of type, props that can be read); a hand-built or throwing object is not. Never throws. */
  drawable(v: unknown): boolean;
}

/** Options for `Nui.utils.hostParts`. */
export interface NuiHostPartsOptions<V = unknown> {
  /** The budget of elements looked at, shared by nested reads. Default `{ left: 2000 }`. */
  scan?: { left: number };
  /** The most parts kept; parts past it are counted in `found` and dropped. Default 4,000. */
  max?: number;
  /** Reads a part as it is found; its result is the part's `value`. A throw reads as `undefined`. */
  read?: (kind: string, el: React.ReactElement, chain: React.ReactElement[]) => V;
}
/** One part found by `Nui.utils.hostParts`. */
export interface NuiHostPart<V = unknown> {
  kind: string;
  el: React.ReactElement;
  /** The hosts round the part, outermost first. */
  chain: React.ReactElement[];
  value: V | undefined;
}
/** What `Nui.utils.hostParts` returns. */
export interface NuiHostPartsResult<V = unknown> {
  parts: NuiHostPart<V>[];
  rest: React.ReactNode;
  found: number;
}


// ---- 10-actions ----
// ---- 10-actions: Button, Badge, Kbd, Separator, Avatar, Tooltip, IconChip, MetaChip, Figure, EmptyState,
//      ProgressBar, PathText, AvatarStack, StepDots, WorkingIcon ----
// Sizes follow DENSITY.md §7; icon props take kit icon names (Nui.Icon.names()); shortcuts read in
// Windows words ("Ctrl K") unless `platform` is `'macos'` (`Platform` is declared in 00-core).

/** One of the eight Notorious tones used by avatars, empty states and plain icons (the deprecated IconChip too). */
export type NuiTone = 'signal' | 'amber' | 'green' | 'blue' | 'violet' | 'pink' | 'red' | 'neutral';

/** Props every kit component accepts and passes to its root element. */
/** `slot`, `className` and `class` come from `NuiBaseProps` (00-core): `slot` fills a parent's node prop, and the two class attributes are merged onto the root after the kit's own classes. */
export interface NuiCommonProps extends NuiBaseProps {
  /** Inline styles for the root element: an object of CSS values. A value that is not text or a finite number is dropped, `background-color` is read as `backgroundColor`, and a string, array or element given as the style is ignored. */
  style?: React.CSSProperties;
  /** Root element id. */
  id?: string;
  /** Native tooltip text on the root element (not used by EmptyState, whose `title` is its heading). */
  title?: string;
  /** ARIA role override for the root element. */
  role?: string;
  /** Any `aria-*` or `data-*` attribute is passed through to the root element. */
  [attribute: `aria-${string}` | `data-${string}`]: string | number | boolean | undefined;
}

// Existing, unchanged, for reference (KIT-ADDITIONS.md section 2.2):
//   types/20-forms.d.ts:  export type NuiBool = boolean | 'true' | 'false';
//   types/60-canvas.d.ts: export type NuiNumberish = number | string;

/** A person or an agent. A string is the name; "Name:tone" sets the tone when the part after the last colon is one of the eight tones ("Research agent:violet"), and otherwise the colon stays in the name. An object may also be given as a JSON string. Bidi embedding and override characters (U+202A to U+202E, U+2066 to U+2069) are dropped from names. Read with `Nui.Avatar.person`. */
export type NuiPerson = string | { name?: string; tone?: NuiTone; icon?: string; src?: string };

/** One action button. A string is its label. */
export type NuiAction =
  | string
  | {
      /** The verb, in sentence case ("Try again"). */
      label?: string;
      /** Button variant. When absent, the component's rule for its position decides. */
      variant?: 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link';
      /** A kit icon name before the label. */
      icon?: string;
      /** What `onAction` reports. Default: the label's text. */
      value?: string;
      /** Dims the button and makes it inert. */
      disabled?: NuiBool;
      /** Draws Button's `loading` state. */
      loading?: NuiBool;
      /** Called when this button is pressed, before the component's own `onAction`. */
      onClick?: React.MouseEventHandler<HTMLButtonElement>;
    };

/** Actions as an array, a JSON array string, or "Locate|Try again" (split on "|" only, so a comma stays in its label). Entries that are not strings or objects, and labels empty after trimming, are skipped, and each component caps the count. An object's `variant` is read with `U.oneOf`. Read with `Nui.Button.actions`. */
export type NuiActions = NuiAction[] | string;

/** One action as `Nui.Button.actions` returns it. */
export interface NuiReadAction {
  label: string;
  /** null when the action named no known variant: the component's rule for its position decides. */
  variant: 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link' | null;
  /** '' when there is none. */
  icon: string;
  value: string;
  disabled: boolean;
  loading: boolean;
  onClick: React.MouseEventHandler<HTMLButtonElement> | null;
}

/** One person as `Nui.Avatar.person` returns it. */
export interface NuiReadPerson {
  name: string;
  tone: NuiTone;
  /** '' when there is none. */
  icon: string;
  /** '' when there is none. */
  src: string;
}

export interface ButtonProps extends NuiCommonProps {
  /** Visual style. `default` is the ink pill (one per view), `outline` the white pill with a hairline (ref2's export pill), `assistant` the accent fill reserved for Ask an agent. `signal` is the deprecated name of `assistant` and draws it (`data-variant="assistant"`). Default `'default'`. */
  variant?: 'default' | 'secondary' | 'outline' | 'ghost' | 'glass' | 'assistant' | 'destructive' | 'link'
    /** @deprecated Use `'assistant'`; `signal` draws it. */
    | 'signal';
  /** Height: `sm` 32 (`control-sm`, `text-label`, padding 12, icon `sm`), `default` 36 (`control-md`, `text-body-medium`, padding 16, icon `md`), `lg` 40 (`control-lg`, padding 20, icon `lg`). The `icon` sizes are circles of the same heights (32, 36, 40) and show only the icon. Default `'default'`. */
  size?: 'default' | 'sm' | 'lg' | 'icon' | 'icon-sm' | 'icon-lg';
  /** What the button sits on. `'ground'` (the title bar, the sidebar) makes `secondary`, `outline` and `ghost` hover in `accent-on-ground`, which shows against the ground; `'panel'` (a panel, card or popover) hovers in `accent`. Sets `data-surface`. Default `'panel'`. */
  surface?: 'panel' | 'ground';
  /** Kit icon name (or a registered `ms:` symbol) drawn before the label (the only content for icon sizes), at the size's icon. `'none'` or `false` draws none. */
  icon?: string | false;
  /** Kit icon name drawn after the label. Ignored for icon sizes. `'none'` or `false` draws none. */
  iconRight?: string | false;
  /** Shortcut shown as muted key caps after the label, one cap per key: `"Ctrl K"`, `"Ctrl+K"`, `"mod+K"` and `["Ctrl", "K"]` all draw Ctrl and K. A Kbd `sm` in `sm` buttons. Also named in `aria-keyshortcuts` (`"Control+K"`) unless that is given or a part is not a key. Ignored for icon sizes. */
  kbd?: string | string[];
  /** How the key caps read: Windows words (`Ctrl`, `Shift`, `Alt`, `Win`) or macOS glyphs (⌘ ⇧ ⌥ ⌃). `Mod` is Ctrl on Windows and ⌘ on macOS. Default `'windows'`. */
  platform?: Platform;
  /** Accessible name for icon-only buttons. Falls back to the children text, then to a word for a kit icon (`x` is "Close"; `assistant`, `sparkles` and the deprecated `claude` are "Ask an agent"), then to "Button"; a name that is not a kit icon is never read out. */
  label?: string;
  /** Disables the button and dims it to 50%. Accepts `"true"` / `"false"` strings. */
  disabled?: boolean | 'true' | 'false';
  /** The button cannot be used now (Undo with nothing to undo) but stays a target: it draws dimmed at `opacity-disabled`, sets `aria-disabled="true"` and `data-unavailable`, keeps the pointer and the keyboard so its tooltip can say why, and ignores its press. Unlike `disabled`, which leaves the keyboard order (#3228 amendment, pending upstream). */
  unavailable?: NuiBool;
  /** Work under way: `loader-circle` replaces the icon (or comes before the label), turning once every `duration-spin`, still under reduced motion. Sets `aria-busy="true"` and `aria-disabled="true"`; clicks are ignored; focus, label and width are kept (a button with no icon grows by the loader and its gap). */
  loading?: NuiBool;
  /** The button opens something: `aria-haspopup` with this value, and `aria-expanded` from `open`. Unknown values are unset. */
  popup?: 'menu' | 'dialog' | 'listbox';
  /** What it opens is showing: `aria-expanded="true"` (with `popup`), `data-state="open"`, and the variant's hover look held. Default `false`. */
  open?: NuiBool;
  /** Native button type. Default `'button'`. */
  type?: 'button' | 'submit' | 'reset';
  /** Form field name, for submit buttons. */
  name?: string;
  /** Form field value, for submit buttons. */
  value?: string | number;
  /** Click handler. Not called while `loading`. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The label: a verb in sentence case ("New note", "Ask an agent"). */
  children?: React.ReactNode;
}
export declare function Button(props: ButtonProps): React.ReactElement;
export declare namespace Button {
  /** How every group reads an `actions` prop: at most `max` actions (3 when `max` is absent, below 1 or not finite; never more than 20), each with its value defaulting to its label. */
  function actions(value: unknown, max?: number): NuiReadAction[];
}

export interface BadgeProps extends NuiCommonProps {
  /** Color. `assistant` for the board agent's work ("Edited by Board agent": `assistant-soft`, `assistant-border`, `assistant`), `signal` for "New", `success` for a positive state, `outline` for a quiet hairline badge. Default `'neutral'`. */
  tone?: 'neutral' | 'outline' | 'signal' | 'assistant' | 'success' | 'warning' | 'danger' | 'info' | 'violet' | 'pink';
  /** Height: `default` 24 (`chip-sm`), `sm` 20 (its label on a 16 line). Default `'default'`. */
  size?: 'default' | 'sm';
  /** Kit icon name drawn before the text, at `xs` (14) at both sizes. `'none'` or `false` draws none. */
  icon?: string | false;
  /** Draws a 6px dot in the tone color before the text (a status light). */
  dot?: boolean | 'true' | 'false';
  /** The badge text: one or two words. */
  children?: React.ReactNode;
}
export declare function Badge(props: BadgeProps): React.ReactElement;

export interface KbdProps extends NuiCommonProps {
  /** The shortcut, one cap per key. Split on spaces and `+`, and a modifier glyph run together with its key is two keys: `"Ctrl K"`, `"Ctrl+K"`, `"mod+K"` and `"⌘K"` all draw Ctrl and K on Windows; `"Ctrl++"` is Ctrl and plus. An array gives one cap per entry. Real key names take Windows' case whatever case they arrive in, and are read without their spaces (`"alt+f4"` is Alt F4, `PgUp` and `["Page Up"]` are PageUp: F1 to F24, the arrows, the page, Home, End, Insert, Pause, Menu, PrintScreen and lock keys); any other word is kept as written and is not announced (`"Ctrl Click"` draws Ctrl Click and sets no `aria-keyshortcuts`). A modifier written twice is drawn once. An arrow written as a word (`up`, `ArrowUp`) reads Up on Windows and ↑ on macOS; an arrow glyph stays a glyph on both. At most 8 caps, each at most 24 characters. When it yields no cap, the children are used. */
  keys?: string | string[];
  /** How modifiers read: `'windows'` draws the words Ctrl, Shift, Alt and Win; `'macos'` draws ⌘ ⇧ ⌥ ⌃ (and ↩ ⌫ for Enter and Backspace). `Mod` is Ctrl on Windows and ⌘ on macOS; a ⌘ written in `keys` reads Ctrl on Windows; `Win` reads ⌘ on macOS. Sets `data-platform`. Default `'windows'`. */
  platform?: Platform;
  /** Cap height: `default` 20 (`kbd-height`), `sm` 18. Default `'default'`. */
  size?: 'default' | 'sm';
  /** Used as the keys when `keys` is not given. */
  children?: React.ReactNode;
}
export declare function Kbd(props: KbdProps): React.ReactElement;
export declare namespace Kbd {
  /** The caps Kbd draws for a shortcut: `caps('mod+K')` is `['Ctrl', 'K']`, `caps('Mod K', 'macos')` is `['⌘', 'K']`, `caps('win+up')` is `['Win', 'Up']`. */
  function caps(keys: string | string[], platform?: Platform): string[];
  /** The same shortcut as `aria-keyshortcuts` takes it: `'Control+K'`, `'Meta+K'` (Mod K on macOS), `'Meta+Z'` (Win Z), `'Meta+ArrowUp'` (Win Up). `'Control+Plus'` (Ctrl +). Empty when there is no key, or when a part is not a key a person can press (`'Ctrl Click'`, `'F25'`), so the caller sets no `aria-keyshortcuts`. */
  function ariaKeys(keys: string | string[], platform?: Platform): string;
}

export interface SeparatorProps extends NuiCommonProps {
  /** Direction of the rule. Default `'horizontal'`. */
  orientation?: 'horizontal' | 'vertical';
  /** Text centered on the rule, e.g. "or" or "Earlier today", or one part such as a Badge, centered in the line. A non-decorative rule is named by it: text as `aria-label` (invisible characters dropped), parts through `aria-labelledby`; a name you pass wins. */
  label?: React.ReactNode;
  /** When true (the default) the rule is hidden from assistive technology (`role="none"`); set false for a meaningful division (`role="separator"`). */
  decorative?: boolean | 'true' | 'false';
  /** Slots: a `Nui.Slot` named `label`, or a child with `slot="label"`, fills `label` when the prop is absent (SPEC.md section 4). Other children are not drawn. */
  children?: React.ReactNode;
}
export declare function Separator(props: SeparatorProps): React.ReactElement;

export interface AvatarProps extends NuiCommonProps {
  /** The person or agent. Initials are taken from the first and last words, and the name is the accessible label. */
  name?: string;
  /** Diameter in px, each the token of the slot it fills: 24 `chip-sm` (the smallest, a one-line row), 28 `chip-md`, 32 `control-sm` (the default), 40 `control-lg`. One initial up to 32 and two at 40, at weight 600: measured with the real font, the widest pair ("WM") clears the edge by `space-1` only at 40. Other numbers (or `"36"`, `"28px"` from markup) snap to the nearest step; a value that is not a finite number is 32. Default `32`. */
  size?: 24 | 28 | 32 | 40 | '24' | '28' | '32' | '40'
    /** @deprecated 16 and 20 draw 24, the floor: below it an initial has no room inside the edge. */
    | 16 | 20 | '16' | '20';
  /** Initials on a tinted ground in this tone. Default `'neutral'`. Ignored when a gradient is set. */
  tone?: NuiTone;
  /** A soft two-tone blob instead of initials (ref7's speaker avatars). Default `'none'`. */
  gradient?: 'none' | 'sunrise' | 'ocean' | 'meadow' | 'dusk';
  /** Image URL (http, https, data:image, blob, file or a relative path); replaces initials and gradient, and keeps a 1px `border` edge. Other schemes, such as `javascript:`, are ignored. */
  src?: string;
  /** A second ring outside the avatar's own edge, `focus-ring-gap` (2) wide, in the color of what it sits on: `card`, `ground` (`background`) or `glass` (`glass-strong`). Overlapping avatars and an avatar over a colored edge use it, so circles never merge. Sets `data-ring`. Default `'none'`. */
  ring?: 'none' | 'card' | 'ground' | 'glass';
  /** A kit icon name drawn in place of the initials, in the tone's `-fg`: `assistant` for the board agent, `bot` for an agent. `xs` at 24, `sm` at 28, `md` at 32, `lg` at 40 (`REVIEW-PASS.md` section 4.2). The name stays the accessible label. Ignored when `src` or a `gradient` is set. */
  icon?: string;
}
export declare function Avatar(props: AvatarProps): React.ReactElement;
export declare namespace Avatar {
  /** The initials Avatar draws: the first letters of the first and last words, at most `max`. Two only when `max` is a number of 2 or more; anything else (`NaN`, a string, nothing) gives one. */
  function initials(name: string, max: number): string;
  /** The step a size value draws at: `size('16')` is 24, `size(36)` is 32, `size(NaN)` is 32. */
  function size(value: unknown): 24 | 28 | 32 | 40;
  /** How every group reads a NuiPerson: `person('Research agent:violet')` is `{ name: 'Research agent', tone: 'violet', icon: '', src: '' }`; null when there is no name. Own properties only; a getter is never run. */
  function person(value: unknown): NuiReadPerson | null;
}

export interface TooltipProps extends NuiCommonProps {
  /** The tooltip text. Keep it to a few words. One part on its own (a Kbd) is centered in the line, so the bubble stays 32 high. */
  label?: React.ReactNode;
  /** Which side of the trigger the bubble sits on. Default `'top'`. */
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** Shortcut shown as small key caps inside the bubble, one cap per key (`"Ctrl K"`), and named on the trigger in `aria-keyshortcuts` unless it names one itself or a part is not a key. */
  kbd?: string | string[];
  /** How the key caps read. Default `'windows'`. */
  platform?: Platform;
  /** Mockups draw tooltips open; set false to show only the trigger. The bubble is padded `space-1-5` by `space-3`, so one line is 32 high, and wraps at `menu-width` (280). Default `true`. */
  open?: boolean | 'true' | 'false';
  /** The trigger. A single element receives `aria-describedby` pointing at the bubble (added after any description it already has); inside the canvas's `display: contents` wrapper the element inside it receives them, and the wrapper is kept. With no trigger the bubble is drawn on its own. Slots: a `Nui.Slot` named `label`, or a child with `slot="label"`, fills `label` when the prop is absent and is not part of the trigger (SPEC.md section 4). */
  children?: React.ReactNode;
}
export declare function Tooltip(props: TooltipProps): React.ReactElement;

/** @deprecated Draw an Icon: IconChip now draws a plain `md` (18) Icon in the tone's `-fg`, with no fill, edge or radius. */
export interface IconChipProps extends NuiCommonProps {
  /** Kit icon name (or a registered `ms:` symbol). Default `'dot'`, so no icon draws a # beside the Frame tool's. `'none'` or `false` draws nothing. */
  icon?: string | false;
  /** The glyph's color: `tone-<tone>-fg`, or `muted-foreground` for `neutral`. Default `'neutral'`. */
  tone?: NuiTone;
  /** Read and ignored: every size draws the same 18 glyph. Kept in `data-size` so old markup keeps working. Default `'md'`. */
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Accessible name. Without it the icon is decorative and hidden from assistive technology. */
  label?: string;
}
/** @deprecated Draw an Icon (`<Icon name="table" />`); IconChip draws exactly that, in a span that keeps `nui-icon-chip` and says `data-deprecated="true"`. */
export declare function IconChip(props: IconChipProps): React.ReactElement;

export interface MetaChipProps extends NuiCommonProps {
  /** Kit icon name drawn at `xs` in muted-foreground before the text, e.g. `"link"`. The chip is `chip-sm` (24) high. */
  icon?: string;
  /** The count or short fact, e.g. `"2"`. */
  children?: React.ReactNode;
}
export declare function MetaChip(props: MetaChipProps): React.ReactElement;

export interface FigureProps extends NuiCommonProps {
  /** Muted label above the number, e.g. "Board total". */
  label?: React.ReactNode;
  /** The number as text, exactly as Solve formats it, e.g. `"$785.00"`. The decimal part is drawn in muted-foreground: after a point (`"1,512.50"`), or after a comma when a point groups the digits before it or the comma is not followed by exactly three digits (`"1.512,50"`, `"1 512,50"`, `"12,5"`; `"1,512"` stays whole). Falls back to the children. `"NaN"`, `"undefined"` and `"null"` draw an en dash. */
  value?: string | number;
  /** Muted unit after the number, e.g. `"g"` or `"per person"`. */
  unit?: React.ReactNode;
  /** Muted caption below, e.g. "5 lines · Trip budget". In `label`, `unit` and `caption`, one part on its own (a Badge) is centered in its line. */
  caption?: React.ReactNode;
  /** `default` sets the value at `text-title` size (20/28) in DM Mono at 500; `lg` uses `text-figure` (32/40). Default `'default'`. */
  size?: 'default' | 'lg';
  /** The value as text when `value` is absent. Slots: a `Nui.Slot` named `label`, `unit` or `caption`, or a child with `slot` set to one of them, fills that prop when it is absent (SPEC.md section 4); the text left is the value. */
  children?: React.ReactNode;
}
export declare function Figure(props: FigureProps): React.ReactElement;

export interface EmptyStateProps extends Omit<NuiCommonProps, 'title'> {
  /** Kit icon name, drawn plain at `md` (18) in `muted-foreground` (or the tone's `-fg`), `space-3` above the title. Default `'notepad-text'`. `'none'` or `false` draws none, and its gap goes with it. */
  icon?: string | false;
  /** Replaces the icon with any node: the Clover mark (`<AppMark size={40} />`, which the screen passes) on S-HOME-EMPTY. `false` draws none. Absent, the icon is drawn as the review pass left it. */
  media?: React.ReactNode | false;
  /** Default-size Buttons, `space-3` apart: an array, a JSON string or "New project|Try the sample project". Strings: the first `default`, the rest `outline`. At most 3. Parts (an element, or a list holding one, as Buttons placed with `slot="actions"` are) are drawn as they are, all of them, and take no `onAction`. `action` still works and is ignored when `actions` draws a button or a part. */
  actions?: NuiActions | React.ReactNode;
  /** Called with the pressed action's `value` (its label by default), after the action's own `onClick`. */
  onAction?: (value: string) => void;
  /** `lg`: the title in `text-title` and the description in `text-body`, for an empty page. Default `'default'`. */
  size?: 'default' | 'lg';
  /** The headline: what is empty, in a few words. */
  title?: React.ReactNode;
  /** One sentence on what will appear here and how to start. */
  description?: React.ReactNode;
  /** The way out: a Button (or any node). Text becomes a default-size outline Button, trimmed: a string, a number, or a list of strings (as a Slot named `action` gives it). Ignored when `actions` draws a button. */
  action?: React.ReactNode;
  /** Color of the icon: the tone's `-fg`, or `muted-foreground` for `neutral`. Default `'neutral'`. */
  tone?: NuiTone;
  /** Optional extra content under the action, such as a key hint. Slots: a `Nui.Slot` named `media`, `title`, `description`, `action` or `actions`, or a child with `slot` set to one of them, fills that prop when it is absent (SPEC.md section 4); a title or description holding parts is drawn in a `div`, text in a `p`. */
  children?: React.ReactNode;
}
export declare function EmptyState(props: EmptyStateProps): React.ReactElement;

export interface ProgressBarProps extends NuiCommonProps {
  /** Progress from 0 to `max`, clamped. Absent or not finite draws the indeterminate bar. */
  value?: NuiNumberish;
  /** The value of a full bar. At or below 0, or not finite, is the default. Default `100`. */
  max?: NuiNumberish;
  /** Draws the moving segment. Default `false` (true when `value` is absent). */
  indeterminate?: NuiBool;
  /** What is in progress, above the bar at the start in `text-label` ("Exporting Japan trip 2027"). The bar's accessible name (invisible characters dropped from its text); one part on its own is centered in the line; an `aria-label` or `aria-labelledby` the caller passes names the progressbar instead, and `aria-describedby` goes on it too. With no label and no `valueText`, an indeterminate bar is its track alone. */
  label?: React.ReactNode;
  /** The amount, above the bar at the end in `text-caption`, `muted-foreground`, tabular ("1.2 GB of 3.4 GB"). Also the `aria-valuetext`. Default: the percentage, rounded down; none when indeterminate. */
  valueText?: string;
  /** Track height: `default` 8 (`space-2`), `sm` 4 (`space-1`). Default `'default'`. */
  size?: 'default' | 'sm';
  /** `default` fills in `primary`; `danger` in `destructive`, for a run stopped by an error. Default `'default'`. */
  tone?: 'default' | 'danger';
  /** Slots: a `Nui.Slot` named `label`, or a child with `slot="label"`, fills `label` when the prop is absent (SPEC.md section 4). Other children are not drawn. */
  children?: React.ReactNode;
}
export declare function ProgressBar(props: ProgressBarProps): React.ReactElement;

export interface PathTextProps extends NuiCommonProps {
  /** The full path (`C:\Users\Sam\Documents\Notorious\My vault`). String children are used when absent. At most 4,096 characters are read; control, bidi and zero-width characters are dropped. */
  path?: string;
  /** `middle` keeps the last folder whole and shortens what comes before it; `wrap` shows the whole path, breaking only after a separator. Default `'middle'`. */
  mode?: 'middle' | 'wrap';
  /** `small` (`text-small`), `caption` (`text-caption`) or `mono` (`text-mono-small`). Default `'small'`. */
  variant?: 'small' | 'caption' | 'mono';
  /** `muted-foreground`; `false` uses `foreground`. Default `true`. */
  muted?: NuiBool;
  /** Used as the path when `path` is absent. */
  children?: string;
}
export declare function PathText(props: PathTextProps): React.ReactElement;
export declare namespace PathText {
  /** The `[head, tail]` PathText draws, after cleaning: `split('C:\\Trips\\Tokyo')` is `['C:\\Trips\\', 'Tokyo']`, `split('C:\\')` is `['', 'C:\\']`. */
  function split(path: unknown): [string, string];
}

export interface AvatarStackProps extends NuiCommonProps {
  /** The people and agents: a list, a JSON string, or "Sam:blue|Research agent:violet|Board agent:signal". At most 200 are read. */
  people?: NuiPerson[] | string;
  /** Avatars drawn before the count, 1 to 8. Default `3`. */
  max?: NuiNumberish;
  /** Diameter: 24 (`chip-sm`), 28 (`chip-md`) or 32 (`control-sm`). Other values snap to the nearest. Default `28`. */
  size?: 24 | 28 | 32 | '24' | '28' | '32';
  /** What it sits on, passed to each Avatar's `ring`: `card`, `ground`, or `glass` (over the canvas, in its own glass pill). Default `'card'`. */
  variant?: 'card' | 'ground' | 'glass';
  /** Makes the stack one button (on a board it opens the Activity panel). */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The lead of the accessible name. Default "Who's here", read as "Who's here: Sam, Research agent, Board agent and 4 more". */
  label?: string;
}
export declare function AvatarStack(props: AvatarStackProps): React.ReactElement;
export declare namespace AvatarStack {
  /** The people a stack reads: at most 200, each with a name. */
  function people(value: unknown): NuiReadPerson[];
}

export interface StepDotsProps extends NuiCommonProps {
  /** How many steps, 2 to 10. Default `4`. */
  count?: NuiNumberish;
  /** The current step, 1 to `count`. Default `1`. */
  current?: NuiNumberish;
  /** The accessible text. Default "Step {current} of {count}". */
  label?: string;
}
export declare function StepDots(props: StepDotsProps): React.ReactElement;

export interface WorkingIconProps extends NuiCommonProps {
  /** Icon size name: `xs` 14, `sm` 16, `md` 18, `lg` 20, `xl` 24. Default `'md'`. */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  /** `assistant` draws it in the `assistant` color; `current` takes the text color around it. Default `'assistant'`. */
  tone?: 'assistant' | 'current';
  /** Accessible name. Default `'Working'`. An empty string makes it decorative, for a place whose text already says who is working. */
  label?: string;
}
export declare function WorkingIcon(props: WorkingIconProps): React.ReactElement;


// ---- 20-forms ----
// ---- 20-forms: Label, Input, Textarea, Field, Select, Switch, Checkbox, Slider, SliderField, SegmentedControl, Tabs, TonePicker, CopyField, RadioGroup, IconPicker, FilterChip, InlineText ----
// NuiTone, NuiCommonProps and NuiPerson are declared in 10-actions, Platform in 00-core, NuiNumberish in 60-canvas.

/** A boolean prop that also accepts the strings static canvas markup produces. Anything else (an object, an array, a function) is read as unset, so the prop keeps its default rather than turning on. */
export type NuiBool = boolean | 'true' | 'false';

/** An item of a SegmentedControl or Tabs: a plain string, or an object. */
export type NuiChoiceItem =
  | string
  | {
      /** Visible text. May be omitted for an icon-only item, which takes its accessible name from `value`, else from the icon's name (`"layout-list"` is read as "Layout list"), and is drawn as a circle: in a SegmentedControl, and in pill Tabs. */
      label?: React.ReactNode;
      /** The value that `value` on the control is matched against. Defaults to the label text, else the icon name. */
      value?: string;
      /** A kit icon name (or a registered `ms:` name) drawn before the label (`md` 18; `sm` 16 on a small SegmentedControl). It is drawn filled while the item is chosen. `false`, `"none"` or blank draws none. */
      icon?: string | false;
      /** A count drawn after the label as a small neutral Badge, e.g. a board's note count. */
      count?: string | number;
      /** Dims the item and takes it out of the keyboard order. */
      disabled?: NuiBool;
      /** SegmentedControl only: the item cannot apply now but stays a target: it draws dimmed at `opacity-disabled`, sets `aria-disabled="true"` and `data-unavailable`, keeps its place in the keyboard order and ignores its press. Unlike `disabled`, which leaves the keyboard order. `disabled` wins over it (#2962 amendment, pending upstream). */
      unavailable?: NuiBool;
      /** SegmentedControl only: why an `unavailable` item cannot apply, shown in a tooltip under it on hover and keyboard focus (Escape hides it) and read as the item's description. */
      reason?: string;
      /** Tabs only: a `space-2` dot in `tone-signal-fg` (an attention cue, never the selection blue) at the icon's top end (beside the label when there is no icon), for news the reader has not seen. The tab's description adds "New activity", so the dot is heard as well as seen. */
      dot?: NuiBool;
      /** Tabs only: the tab's shortcut, shown in its tooltip as key caps and set as `aria-keyshortcuts`. Split like Kbd's `keys` (`"Ctrl Alt 1"`, `"Mod 1"`). */
      kbd?: string | string[];
    };

/** Items as an array, a JSON array string, or `"a|b|c"` / `"a, b"` from markup. At most 50 are drawn. A repeated value takes the next free number ("Planning 2"), so only one item is ever chosen. An entry that is not a string, a finite number or an item object (a Symbol, a function, a nested list, an element) is skipped. Bidi embedding and override characters (U+202A to U+202E) are dropped from labels and names, so a pasted name cannot draw itself reversed. */
export type NuiChoiceItems = NuiChoiceItem[] | string;

export interface LabelProps extends NuiCommonProps {
  /** The id of the control this label names; clicking the label focuses that control. */
  htmlFor?: string;
  /** Adds a muted "Required" word after the text. Notorious never uses an asterisk. */
  required?: NuiBool;
  /** Short muted text on the right of the row, such as `"2 places"` or a character count. A part (a Kbd, a Badge) is drawn as a row centered on the label's line, so a part up to 20 high keeps the row at 20. Also filled from children (a slot): a child `Nui.Slot` with `name="hint"`, or a child carrying `slot="hint"`; the prop wins when both are given. */
  hint?: React.ReactNode;
  /** The label text, in sentence case. With slots among the children, the text around them is joined and its ends trimmed (the markup's line breaks and indentation), and whitespace alone is no text. */
  children?: React.ReactNode;
}
export declare function Label(props: LabelProps): React.ReactElement;

export interface InputProps extends NuiCommonProps {
  /** Id of the inner `input`, for a Label's `htmlFor`. */
  id?: string;
  /** Form field name of the inner `input`. */
  name?: string;
  /** Native input type. Default `'text'`. */
  type?: 'text' | 'search' | 'email' | 'number' | 'password' | 'url' | 'tel';
  /** Text shown in `subtle-foreground` while the field is empty. */
  placeholder?: string;
  /** Initial text of an uncontrolled field. String `children` are used when neither this nor `value` is given. */
  defaultValue?: string | number;
  /** Current text. Controlled only together with `onChange`; without a handler it is used as the initial text. Kept exactly as given, bidi controls included, since it is the reader's own text; the placeholder, suffix, title and `aria-*` text drop bidi overrides. */
  value?: string | number;
  /** Change handler of the inner `input`. Makes `value` controlled. */
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  /** A kit icon name (or a registered `ms:` name) drawn at the start in `muted-foreground`: `md` 18, `sm` 16 on a small field, `lg` 20 on a large one. `false`, `"none"` or blank draws none, and the start padding stays the field's. */
  icon?: string | false;
  /** A trailing shortcut, drawn as `sm` key caps with the kit's Kbd and announced through `aria-keyshortcuts` (an own `aria-keyshortcuts` wins). Split like Kbd's `keys`: `"Ctrl K"`, `"Ctrl Shift P"`, or `"Mod K"` for the platform's main modifier. A Mac glyph given on Windows is shown in words (`"⌘K"` shows Ctrl K). */
  kbd?: string | string[];
  /** The platform the shortcut is shown for: words on `'windows'` (Ctrl, Shift), Apple's glyphs on `'macos'`. Default `'windows'`. */
  platform?: Platform;
  /** Trailing muted text, e.g. `"USD"`, cut with an ellipsis past a third of the field. In a crowded field the suffix gives way first and then the key cap, so the shortcut stays whole as long as it can; the typed text always keeps two fifths of the width. Also filled from children (a slot): a child `Nui.Slot` with `name="suffix"`, or a child carrying `slot="suffix"`; the prop wins when both are given. */
  suffix?: React.ReactNode;
  /** Height: `sm` 32 (`control-sm`, text 14), `default` 36 (`control-md`, text 15), `lg` 40 (`control-lg`, text 15). Default `'default'`. */
  size?: 'default' | 'sm' | 'lg';
  /** Draws a `danger` border and sets `aria-invalid`. */
  invalid?: NuiBool;
  /** Disables the field and dims it to 50%. */
  disabled?: NuiBool;
  /** The text can be selected but not changed; the field takes a `muted` fill. Focus still draws the halo, so a reader tabbing to a result sees where they are. */
  readOnly?: NuiBool;
  /** Sets the text in DM Mono (`text-mono`, 14), for values Solve reads, such as `"$450"`. */
  mono?: NuiBool;
  /** Native `required` on the inner `input`. */
  required?: NuiBool;
  /** Focuses the inner `input` on mount. */
  autoFocus?: NuiBool;
  /** Native `autoComplete` of the inner `input`. Like `inputMode`, `maxLength`, `minLength`, `pattern`, `min`, `max`, `step`, `spellCheck`, `tabIndex` and any `aria-*`, it goes to the `input`; `className`, `style`, `title` and `data-*` go to the wrapper. A `tabIndex` is rounded, and dropped when it is not a number from -32767 to 32767. A `style` may name properties as CSS does (`"background-color"`); they are drawn as such. */
  autoComplete?: string;
  /** Native `inputMode` of the inner `input` (the on-screen keyboard to offer). */
  inputMode?: 'none' | 'text' | 'decimal' | 'numeric' | 'tel' | 'search' | 'email' | 'url';
  /** Native `maxLength` of the inner `input`. */
  maxLength?: number;
  /** Focus handler of the inner `input`. */
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  /** Blur handler of the inner `input`. */
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  /** Key handler of the inner `input`. */
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  /** Initial text (see `defaultValue`). On a canvas it may stand beside a suffix slot: With slots among the children, the text around them is joined and its ends trimmed (the markup's line breaks and indentation), and whitespace alone is no text. */
  children?: React.ReactNode;
}
export declare function Input(props: InputProps): React.ReactElement;

export interface TextareaProps extends NuiCommonProps {
  /** Element id, for a Label's `htmlFor`. */
  id?: string;
  /** Form field name. */
  name?: string;
  /** Visible lines (1 to 40), 24px each inside 8px of padding: one row is 40 high, like a `lg` Input, and four are 112. Default `4`. */
  rows?: number | string;
  /** Text shown in `subtle-foreground` while the field is empty. */
  placeholder?: string;
  /** Initial text of an uncontrolled field. String `children` are used when neither this nor `value` is given. */
  defaultValue?: string;
  /** Current text. Controlled only together with `onChange`. */
  value?: string;
  /** Change handler. Makes `value` controlled. */
  onChange?: React.ChangeEventHandler<HTMLTextAreaElement>;
  /** Draws a `danger` border and sets `aria-invalid`. */
  invalid?: NuiBool;
  /** Disables the field and dims it to 50%. */
  disabled?: NuiBool;
  /** The text can be selected but not changed; the field takes a `muted` fill. Focus still draws the halo. */
  readOnly?: NuiBool;
  /** Sets the text in DM Mono (`text-mono`, 14 on a 24px line, the same line as the body text). */
  mono?: NuiBool;
  /** Native `required`. */
  required?: NuiBool;
  /** Focuses the field on mount. */
  autoFocus?: NuiBool;
  /** Native `maxLength`. */
  maxLength?: number;
  /** Initial text (see `defaultValue`). */
  children?: string;
}
export declare function Textarea(props: TextareaProps): React.ReactElement;

export interface FieldProps extends NuiCommonProps {
  /** The label text, drawn with the kit's Label. Also filled from children (a slot): a child `Nui.Slot` with `name="label"`, or a child carrying `slot="label"`; the prop wins when both are given. */
  label?: React.ReactNode;
  /** The control's id, given to a child that has none. A child with its own id keeps it and the label points at that id, so the label never names an element that is not there; with neither, the Field generates one. For a SegmentedControl, Tabs or TonePicker child it is the group's id, and the group is named with `aria-labelledby`. */
  htmlFor?: string;
  /** Helper text under the control (under the label in `horizontal`), in `text-small` (14 on 20) and `muted-foreground`. Linked with `aria-describedby`. Also filled from children (a slot): a child `Nui.Slot` with `name="description"`, or a child carrying `slot="description"`; the prop wins when both are given. */
  description?: React.ReactNode;
  /** An error message in `text-small` and `danger` after an `xs` (14) alert icon. Also marks the child kit control `invalid` (a native child gets `aria-invalid`). Also filled from children (a slot): a child `Nui.Slot` with `name="error"`, or a child carrying `slot="error"`; the prop wins when both are given. */
  error?: React.ReactNode;
  /** Adds the muted "Required" word to the label, and passes `required` to an Input, Textarea, Select or native form control child. */
  required?: NuiBool;
  /** Muted text at the right of the label row, e.g. `"8 / 40"`. Also filled from children (a slot): a child `Nui.Slot` with `name="hint"`, or a child carrying `slot="hint"`; the prop wins when both are given. */
  hint?: React.ReactNode;
  /** `vertical` puts the label above the control (`space-2` apart); `horizontal` puts the label (and description) left and the control right, `field-gap` (20) apart, for switches. Default `'vertical'`. */
  orientation?: 'vertical' | 'horizontal';
  /** Whether the control fills the column. Default `false` for a lone Button (the kit's, a native `button`, or the canvas's `x-import` of `Nui.Button`), which keeps its own width at the column's start; `true` for anything else, as before. The description and the error always take the column. */
  stretch?: boolean | 'true' | 'false';
  /** The control: one element (Input, Select, Switch…), or several elements, which sit in a wrapping row. */
  children?: React.ReactNode;
}
export declare function Field(props: FieldProps): React.ReactElement;

/** A person for a Select's avatar: a NuiPerson (a name, `"Name:tone"`, `{ name, tone, icon, src }` or its JSON), where `image` is also read as the picture when `src` is absent. */
export type NuiSelectPerson = NuiPerson | { name?: string; tone?: NuiTone; icon?: string; src?: string; image?: string };

/** One option of a Select's list: a string, or an object. */
export type NuiSelectOption =
  | string
  | {
      /** Visible text, in `text-body-medium` (`text-label` in a `sm` Select), cut with an ellipsis and titled with its full text. */
      label?: React.ReactNode;
      /** What `onValueChange` reports, and what the Select's `value` is matched against (beside the label's text). Defaults to the label's text. */
      value?: string;
      /** A kit icon name (or a registered `ms:` name) in the lead column, `md` (`sm` in a `sm` Select), filled on the chosen option. */
      icon?: string | false;
      /** Colors `icon` in `tone-<tone>-fg`, and tints an `avatar` that names no tone of its own. */
      tone?: NuiTone;
      /** A person for an Avatar 24 in the lead column, in place of `icon`: a board's authors, say, with `icon: 'bot'` for an agent. */
      avatar?: NuiSelectPerson;
      /** A muted second line in `text-caption`; the row is then 48 (`control-xl`), as a Menu row with a description. */
      description?: React.ReactNode;
      /** Dims the option to 50%, takes it out of the keyboard order and stops it being chosen. */
      disabled?: NuiBool;
    };

/** An option as `Select.options` reads it. */
export interface NuiReadSelectOption {
  label: React.ReactNode;
  /** The label's plain text, `''` when it is an element. */
  text: string;
  value: string;
  icon: string;
  tone: NuiTone | '';
  avatar: NuiReadSelectPerson | null;
  description: React.ReactNode | null;
  disabled: boolean;
}

/** A person as `Select.person` reads it. */
export interface NuiReadSelectPerson {
  name: string;
  tone: NuiTone;
  /** Whether the person named a tone of its own, which then wins over the Select's `tone`. */
  toned: boolean;
  icon: string;
  src: string;
}

export interface SelectProps extends NuiCommonProps {
  /** Id of the trigger button, for a Label's `htmlFor`. */
  id?: string;
  /** Accessible name when no Label or Field points at the trigger; not drawn. Without it, `id` or an `aria-*` name, the placeholder names it. */
  label?: string;
  /** Sets `aria-required` on the trigger. A Field with `required` passes it on. */
  required?: NuiBool;
  /** The chosen option's text, as shown in the trigger. String `children` are used when it is omitted. Cut with an ellipsis when it does not fit; plain text then also carries its full text as a `title`, as the description and placeholder do. Also filled from children (a slot): a child `Nui.Slot` with `name="value"`, or a child carrying `slot="value"`; the prop wins when both are given. */
  value?: React.ReactNode;
  /** Shown in `subtle-foreground` when there is no value. Default `"Choose an option"`. Also filled from children (a slot): a child `Nui.Slot` with `name="placeholder"`, or a child carrying `slot="placeholder"`; the prop wins when both are given. */
  placeholder?: React.ReactNode;
  /** A kit icon name (or a registered `ms:` name) drawn before the value as a plain glyph at the default icon size, `md` 18, or `sm` 16 on a small trigger; a large trigger keeps 18, beside its 20 chevron. No chip: its box is the glyph's own. In `muted-foreground`, or in the tone's color when `tone` is set. Beside a `description` it sits centered on the value's line. `false`, `"none"` or blank draws none, and no gap. */
  icon?: string | false;
  /** Colors `icon` in `tone-<tone>-fg` (ref2's outcome rows), and tints an `avatar` that names no tone of its own. A Notorious addition to the contract. */
  tone?: NuiTone;
  /** A person for an Avatar drawn before the value, as Avatar.person reads one: a name, `"Research agent:violet"`, or `{ name, tone, icon, src }` (or `image` for `src`), or its JSON from markup. An `icon` (`bot` for an agent) draws in place of the initials; the person's own tone wins over `tone`. 24 (`chip-sm`, the Avatar floor) beside one line, 32 (`control-sm`, the Avatar default) beside a description. Takes the place of `icon`. A person with no visible name draws no avatar. */
  avatar?: NuiSelectPerson;
  /** The Avatar's gradient blob. Default `'none'` (initials on the tone). */
  avatarGradient?: 'none' | 'sunrise' | 'ocean' | 'meadow' | 'dusk';
  /** A second, muted line under the value (ref5's "Calm, Reassuring"). Shown only with a value. Also filled from children (a slot): a child `Nui.Slot` with `name="description"`, or a child carrying `slot="description"`; the prop wins when both are given. */
  description?: React.ReactNode;
  /** Height: `sm` 32 (`control-sm`), `default` 36 (`control-md`), `lg` 40 (`control-lg`). A description makes the trigger two lines tall (56). Default `'default'`. */
  size?: 'default' | 'sm' | 'lg';
  /** Draws the open state: focus border and halo, and a chevron pointing up. With `options`, also draws the list open under the trigger, `space-1` below it and as wide, over what follows: Menu's rows, the chosen option marked with a dot. The trigger and the list then sit in one `nui-select__root` box; the trigger keeps `className`, `style` and every other prop. Default `false`. */
  open?: NuiBool;
  /** The list the Select opens: a list, a JSON array, or `"7 days|30 days|90 days|Forever"` from markup (split on `|` only). At most 100 are drawn. The option whose value or text is the Select's `value` is the chosen one. A repeated value takes the next free number. Drawn only while `open`. */
  options?: NuiSelectOption[] | string;
  /** Called with an option's value when it is clicked, or chosen with Enter or Space. Not called for a disabled option or a disabled Select. */
  onValueChange?: (value: string) => void;
  /** Disables the trigger and dims it to 50%. */
  disabled?: NuiBool;
  /** Draws a `danger` border and sets `aria-invalid`. Focus and the open state then take the `danger` halo, as an invalid Input does. */
  invalid?: NuiBool;
  /** Click handler: open the option list (a Menu) from here. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The value, when `value` is omitted. With slots among the children, the text around them is joined and its ends trimmed (the markup's line breaks and indentation), and whitespace alone is no text. The words of a value given as an element (a span carrying `slot="value"`) choose the matching option, and a placeholder's words name the trigger. */
  children?: React.ReactNode;
}
export declare function Select(props: SelectProps): React.ReactElement;
export declare namespace Select {
  /** How a Select reads `avatar`: the person drawn, or null when there is no visible name. Own properties only; a getter is never run. */
  function person(value: unknown): NuiReadSelectPerson | null;
  /** How a Select reads `options`: the options its list draws, in order, at most 100, each value unique. Never throws. */
  function options(value: unknown): NuiReadSelectOption[];
}

export interface SwitchProps extends NuiCommonProps {
  /** Id of the switch button, for a Label's `htmlFor`. */
  id?: string;
  /** Whether it is on. Controlled only together with `onCheckedChange`; otherwise the initial state, and a click flips it. */
  checked?: NuiBool;
  /** The initial state of an uncontrolled switch. */
  defaultChecked?: NuiBool;
  /** Called with the new state on every click. */
  onCheckedChange?: (checked: boolean) => void;
  /** Track size: `default` 40 x 24 (a 20 knob), `sm` 32 x 20 (a 16 knob, with a hit target grown to 24 high). Default `'default'`. */
  size?: 'default' | 'sm';
  /** Disables the switch and dims it to 50%. */
  disabled?: NuiBool;
  /** Accessible name when no visible label points at it. Without `label`, string `children`, `id` or `aria-labelledby` the name is "Toggle". */
  label?: string;
  /** Click handler, called before the switch flips; call `preventDefault()` to keep it as it is. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The accessible name, when `label` is omitted. Not drawn. */
  children?: string;
}
export declare function Switch(props: SwitchProps): React.ReactElement;

export interface CheckboxProps extends NuiCommonProps {
  /** Id of the checkbox button. Generated when a label is given and no id is. */
  id?: string;
  /** Whether it is ticked. Controlled only together with `onCheckedChange`; otherwise the initial state. */
  checked?: NuiBool;
  /** The initial state of an uncontrolled checkbox. */
  defaultChecked?: NuiBool;
  /** Draws a dash (`indeterminate-mark`) instead of the tick (`check-mark`), for "some of these" (`aria-checked="mixed"`). A click makes it ticked. */
  indeterminate?: NuiBool;
  /** Called with the new state on every click. */
  onCheckedChange?: (checked: boolean) => void;
  /** Disables the checkbox and dims it to 50%. */
  disabled?: NuiBool;
  /** Text after the box in `text-label` (14 on 20), as a real `label`. String `children` are used when it is omitted. Also filled from children (a slot): a child `Nui.Slot` with `name="label"`, or a child carrying `slot="label"`; the prop wins when both are given. */
  label?: React.ReactNode;
  /** A muted second line under the label, in `text-small`, linked with `aria-describedby`. Also filled from children (a slot): a child `Nui.Slot` with `name="description"`, or a child carrying `slot="description"`; the prop wins when both are given. */
  description?: React.ReactNode;
  /** Form field name, kept on the button for markup that reads it. */
  name?: string;
  /** Form field value, kept on the button for markup that reads it. */
  value?: string;
  /** Click handler on the box, called before it toggles. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The label, when `label` is omitted. With slots among the children, the text around them is joined and its ends trimmed (the markup's line breaks and indentation), and whitespace alone is no text. */
  children?: React.ReactNode;
}
export declare function Checkbox(props: CheckboxProps): React.ReactElement;

export interface SliderProps extends NuiCommonProps {
  /** Id of the range input, for a Label's `htmlFor`. */
  id?: string;
  /** Form field name. */
  name?: string;
  /** The current value, clamped to `min`..`max`. Controlled only together with `onChange` or `onValueChange`; otherwise the initial value. Default `50` (or the middle of a range that excludes 50). */
  value?: number | string;
  /** The initial value of an uncontrolled slider. */
  defaultValue?: number | string;
  /** Lowest value. Default `0`. A `max` not above `min` resets both to 0..100. */
  min?: number | string;
  /** Highest value. Default `100`. */
  max?: number | string;
  /** Step between values. Default `1`; must be positive. */
  step?: number | string;
  /** Disables the slider and dims it to 50%. */
  disabled?: NuiBool;
  /** Accessible name when no visible label points at it. Without `label`, string `children`, `id` or `aria-labelledby` the name is "Value". */
  label?: string;
  /** Native change handler of the range input. */
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  /** Called with the new number on every change. */
  onValueChange?: (value: number) => void;
  /** The accessible name, when `label` is omitted. Not drawn. */
  children?: string;
}
export declare function Slider(props: SliderProps): React.ReactElement;

export interface SliderFieldProps extends NuiCommonProps {
  /** Id of the range input. Generated when omitted. */
  id?: string;
  /** The label above the track. String `children` are used when it is omitted. Also filled from children (a slot): a child `Nui.Slot` with `name="label"`, or a child carrying `slot="label"`; the prop wins when both are given. */
  label?: React.ReactNode;
  /** The value, as on Slider. */
  value?: number | string;
  /** The initial value of an uncontrolled slider. */
  defaultValue?: number | string;
  /** Lowest value. Default `0`. */
  min?: number | string;
  /** Highest value. Default `100`. */
  max?: number | string;
  /** Step between values. Default `1`. */
  step?: number | string;
  /** Disables the slider and dims it and its captions. */
  disabled?: NuiBool;
  /** The value in words, at the right of the label row: `"2 places"`, `"100%"`. On a controlled slider its words are also the `aria-valuetext`, also when it is an element (a Badge from a slot). Also filled from children (a slot): a child `Nui.Slot` with `name="valueLabel"`, or a child carrying `slot="valueLabel"`; the prop wins when both are given. */
  valueLabel?: React.ReactNode;
  /** Caption under the start of the track (ref6's "Slower"). Also filled from children (a slot): a child `Nui.Slot` with `name="minLabel"`, or a child carrying `slot="minLabel"`; the prop wins when both are given. */
  minLabel?: React.ReactNode;
  /** Caption under the end of the track (ref6's "Faster"). Also filled from children (a slot): a child `Nui.Slot` with `name="maxLabel"`, or a child carrying `slot="maxLabel"`; the prop wins when both are given. */
  maxLabel?: React.ReactNode;
  /** Native change handler of the range input. */
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  /** Called with the new number on every change. */
  onValueChange?: (value: number) => void;
  /** The label, when `label` is omitted. With slots among the children, the text around them is joined and its ends trimmed (the markup's line breaks and indentation), and whitespace alone is no text. */
  children?: React.ReactNode;
}
export declare function SliderField(props: SliderFieldProps): React.ReactElement;

export interface SegmentedControlProps extends NuiCommonProps {
  /** The segments: strings, or objects with `label`, `value`, `icon` and `count`. */
  items?: NuiChoiceItems;
  /** The chosen item's value. Controlled only together with `onValueChange`; otherwise the initial choice. Defaults to the first enabled item. */
  value?: string;
  /** The initial choice of an uncontrolled control. */
  defaultValue?: string;
  /** Called with the chosen value on every click. */
  onValueChange?: (value: string) => void;
  /** `pill`: a muted track whose chosen item is a white pill (a radio group). `nav`: no track; the chosen item is a gray pill on the app ground, for a row of places to move between (navigation, `aria-current="page"`). Default `'pill'`. */
  variant?: 'pill' | 'nav';
  /** Height. `pill`: the track is a control's height, `default` 36 (`control-md`, items 32) or `sm` 32 (`control-sm`, items 28). `nav`: items 36 or 32. An icon-only item is a circle of the item height. Default `'default'`. */
  size?: 'default' | 'sm';
  /** Stretches the control to its container and splits the width equally between the items. */
  fullWidth?: NuiBool;
  /** Accessible name of the group, e.g. "Boards" or "Date format". */
  label?: string;
}
export declare function SegmentedControl(props: SegmentedControlProps): React.ReactElement;

export interface TabsProps extends NuiCommonProps {
  /** The tabs: strings, or objects with `label`, `value`, `icon` and `count`. */
  items?: NuiChoiceItems;
  /** The active tab's value. Controlled only together with `onValueChange`; otherwise the initial tab. Defaults to the first enabled tab. */
  value?: string;
  /** The initial tab of an uncontrolled list. */
  defaultValue?: string;
  /** Called with the chosen value on every click. */
  onValueChange?: (value: string) => void;
  /** `underline`: tabs 36 high (`control-md`), padded `space-2` and `space-4` apart (labels 32 apart), the active one over a 2px ink bar (`stroke-emphasis`) on a hairline (ref2's inspector). `pill`: the segmented pill look, a 36 track with 32 tabs; a tab with only an icon is a 32 circle. Default `'underline'`. */
  variant?: 'underline' | 'pill';
  /** Stretches the list to its container and splits the width equally between the tabs. */
  fullWidth?: NuiBool;
  /** Accessible name of the tab list. */
  label?: string;
  /** The platform an item's `kbd` is shown for: words on `'windows'` (Ctrl, Alt), Apple's glyphs on `'macos'`. Default `'windows'`. An icon-only tab, and a tab with a `kbd`, shows a Tooltip under it on hover (after `duration-tooltip-delay`) and at once on keyboard focus; Escape hides it, wherever focus is, until the pointer or focus comes back. */
  platform?: Platform;
}
export declare function Tabs(props: TabsProps): React.ReactElement;

export interface TonePickerProps extends NuiCommonProps {
  /** Offers "No color" first: a swatch of the same size, `card` with a 1px `border-strong` edge and a diagonal line in `muted-foreground`, named "No color", whose value is `'none'`. Default `false`. */
  none?: NuiBool;
  /** The chosen tone, read without regard to case. `'none'` is read only when `none` is set; otherwise it is read as the default, controlled or not. Controlled only together with `onValueChange`; otherwise the initial choice. Default `'signal'`. */
  value?: NuiTone | 'none';
  /** The initial choice of an uncontrolled picker. */
  defaultValue?: NuiTone | 'none';
  /** Called with the chosen tone on every click, `'none'` for "No color". */
  onValueChange?: (tone: NuiTone | 'none') => void;
  /** Which tones to offer, in order. Unknown names and repeats are dropped; an empty list offers all eight. */
  tones?: NuiTone[] | string;
  /** Accessible name of the group. Default `"Color"`. */
  label?: string;
}
export declare function TonePicker(props: TonePickerProps): React.ReactElement;

export interface CopyFieldProps extends NuiCommonProps {
  /** The exact text, drawn as written in `text-mono`. String children are used when it is absent. At most 20,000 characters are drawn; `onCopy` receives the whole value. Bidi embedding, override and isolate characters are left out of the drawn text (never out of what is copied), so a line cannot show one order and copy another. */
  value?: string;
  /** Lines shown before the text scrolls, 1 to 20 (24 each, `text-mono-line`). Over one, line breaks are kept and long lines wrap; one row draws a line break as a space, cuts a long line with an ellipsis and carries the whole line as its title. Default `1`: 40 high, a `control-lg`. */
  rows?: NuiNumberish;
  /** The copied state: the button reads `copiedLabel` with `check`, and a polite live region says "Copied to the clipboard". The app sets and clears it; the kit keeps no timers. */
  copied?: NuiBool;
  /** Called with `value` by the button, or by Ctrl C (Ctrl Insert, or Cmd C on a Mac) while the text has focus. The app writes the clipboard. Not called while the text is empty, when the button is disabled. */
  onCopy?: (value: string) => void;
  /** The button's label. Default `'Copy'`. */
  copyLabel?: string;
  /** The button's label while `copied`. Default `'Copied'`. */
  copiedLabel?: string;
  /** Accessible name when no Field labels it. Default `'Text to copy'`. */
  label?: string;
  /** Id of the text element, for a Field's `htmlFor`. */
  id?: string;
  /** The value, when `value` is absent. */
  children?: string;
}
export declare function CopyField(props: CopyFieldProps): React.ReactElement;

/** One choice of a RadioGroup: a string, or an object. */
export type NuiRadioItem =
  | string
  | {
      /** Visible text, in `text-label`. */
      label?: React.ReactNode;
      /** The value `value` is matched against. Defaults to the label text. */
      value?: string;
      /** A muted line under the label, in `text-small`, linked to the radio with `aria-describedby`. */
      description?: React.ReactNode;
      /** Dims the choice and takes it out of the keyboard order. */
      disabled?: NuiBool;
    };

export interface RadioGroupProps extends NuiCommonProps {
  /** The choices: a list, a JSON string, or `"This board|This project|The whole vault|Read only"` from markup (split on `|` only, so a choice may hold a comma). At most 20. A repeated value takes the next free number, as Tabs does. */
  items?: NuiRadioItem[] | string;
  /** The chosen value. Controlled only together with `onValueChange` (`''`, nothing chosen, included); otherwise the initial choice. A value that names no item chooses none, and a group may start with none chosen. */
  value?: string;
  /** The initial choice of an uncontrolled group. */
  defaultValue?: string;
  /** Called with the chosen value when a radio is chosen. */
  onValueChange?: (value: string) => void;
  /** Native `name` given to every radio. Generated when absent. */
  name?: string;
  /** Accessible name when no Field names it. */
  label?: string;
  /** Disables every choice and dims it to 50%. */
  disabled?: NuiBool;
  /** `vertical` stacks the choices `space-4` apart; `horizontal` wraps them `space-5` apart (`space-4` between wrapped lines). Default `'vertical'`. */
  orientation?: 'vertical' | 'horizontal';
}
export declare function RadioGroup(props: RadioGroupProps): React.ReactElement;

/** One searchable symbol: a kit name or a registered `ms:` name, and the words it is found by. A string is a name without tags. */
export type NuiIconEntry = string | { name?: string; tags?: string[] | string };

export interface IconPickerProps extends NuiCommonProps {
  /** What the search covers: a list or a JSON string (the app passes the Material Symbols catalog). Names `Icon.has` rejects are skipped, as are repeats. At most 10,000 are read, and 64 tags of each. Default: the kit's own names, each found by its words. */
  catalog?: NuiIconEntry[] | string;
  /** @deprecated The British name of `catalog` (ADR-0013), read only when `catalog` is not given. */
  catalogue?: NuiIconEntry[] | string;
  /** Shown before anything is typed: a list or `"folder|plane|wallet"`. Names `Icon.has` rejects are skipped. At most 64. Default: 24 everyday suggestions, from `folder` to `puzzle`. */
  suggested?: string[] | string;
  /** The search text. Controlled only together with `onQueryChange` (`''` included); otherwise the initial text. At most 100 characters are read. Compared without case or accents, `_` and `-` read as spaces: names that start with it come first, then names that hold it, then tag matches. At most 400 cells are drawn. */
  query?: string;
  /** Called with the new search text on every keystroke. */
  onQueryChange?: (query: string) => void;
  /** The chosen icon. Controlled only together with `onValueChange`, `''` (no icon) included. A value not among the cells chooses nothing visible and stays the value. */
  value?: string;
  /** The initial icon of an uncontrolled picker. Default `'folder'`. */
  defaultValue?: string;
  /** Called with the chosen icon's name. */
  onValueChange?: (icon: string) => void;
  /** The glyph's color, or `'none'` for `muted-foreground` (`foreground` on the chosen cell). Controlled only together with `onToneChange`. Default `'none'`. */
  tone?: NuiTone | 'none';
  /** The initial color of an uncontrolled picker. */
  defaultTone?: NuiTone | 'none';
  /** Called with the chosen color, `'none'` for "No color". */
  onToneChange?: (tone: NuiTone | 'none') => void;
  /** Draws the color row (a TonePicker with `none`, labeled "Color") under the grid. Default `true`. */
  colors?: NuiBool;
  /** @deprecated The British name of `colors` (ADR-0013), read only when `colors` is not given. */
  colours?: NuiBool;
  /** Cells per row, 4 to 12, each a 40 square `space-1` apart: 8 columns are 348 wide. In a narrower column the cells give way, square, down to 24, and only then does the grid scroll sideways. Default `8`. */
  columns?: NuiNumberish;
  /** Accessible name of the grid. Default `'Icon'`. */
  label?: string;
  /** Focuses the search field on mount. Default `true`. */
  autoFocus?: NuiBool;
}
export declare function IconPicker(props: IconPickerProps): React.ReactElement;

export interface FilterChipProps extends NuiCommonProps {
  /** The filter's name ("Who"). String children are used when absent. Default `"Filter"`, so a chip always says what it filters. Also filled from children (a slot): a child `Nui.Slot` with `name="label"`, or a child carrying `slot="label"`; the prop wins when both are given. */
  label?: React.ReactNode;
  /** The chosen value ("Research agent"). Empty means not set: the chip is outlined and the label muted. Also filled from children (a slot): a child `Nui.Slot` with `name="value"`, or a child carrying `slot="value"`; the prop wins when both are given. */
  value?: React.ReactNode;
  /** A kit icon name (or a registered `ms:` name) before the label, at `md` 18. `false`, `"none"` or blank draws none. */
  icon?: string | false;
  /** An Avatar 24 before the value, drawn only while the chip is set. */
  avatar?: NuiPerson;
  /** Its menu is open: `aria-expanded` and the hover fill. */
  open?: NuiBool;
  /** Opens its Menu (the app draws it). */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** Shows the remove button while set, in place of the chevron. A function is its handler; `"true"` from markup shows it alone. */
  onRemove?: (() => void) | NuiBool;
  /** The remove button's name, read with the label. Default `"Remove filter"`, read "Remove filter: Who". */
  removeLabel?: string;
  /** Disables both buttons and dims the chip to 50%. */
  disabled?: NuiBool;
  /** The label, when `label` is absent. With slots among the children, the text around them is joined and its ends trimmed (the markup's line breaks and indentation), and whitespace alone is no text. The words of a label or value given as elements (spans carrying `slot`) name the chip and its remove button. */
  children?: React.ReactNode;
}
export declare function FilterChip(props: FilterChipProps): React.ReactElement;

/**
 * The contract every component with text a person wrote follows (SPEC.md section 6, Inline
 * editing). A component lists its parts (`'title'`, `'content'`, `'caption'`, `'label'`, `'cell'`,
 * `'idea'`); `editing` names the one being edited, and `true` names its main text.
 */
export interface NuiInlineEditProps<Part extends string = string> {
  /** The part being edited, drawn as an InlineText field in place (never a popup form): a part name, or `true` for the component's main text (content for Note and Sticky, title for Frame and the cards). `false`, absent or any other value: nothing is being edited. An item being edited draws the editing frame (the `selection` edge, no resize handles). */
  editing?: Part | boolean | 'true' | 'false';
  /** Called with the part and the committed text (trimmed for a single line, cut at its `maxLength`, direction overrides removed) when the person presses Enter (Ctrl Enter or Cmd Enter in multiline text) or leaves the field. Called even when the text did not change; the host compares. */
  onCommit?: (part: Part, value: string) => void;
  /** Called with the part on Escape, and when a single-line part is left empty (unless it allows empty text). */
  onCancel?: (part: Part) => void;
  /** Called with the part on a double click, F2 or Enter on the text: the host decides whether to start editing and sets `editing`. */
  onEditRequest?: (part: Part) => void;
}

export interface InlineTextProps extends NuiCommonProps {
  /** The text. A string or a finite number; anything else is no text. String `children` are used when it is absent. Direction overrides (U+202A to U+202E) are left out of what is drawn and of what the field starts with; a single line draws a line break as a space. */
  value?: string | number;
  /** Draws the field in place of the text: an `input` for a single line, a `textarea` for `multiline` or `wrap`, in the same box. The field takes focus on mount with its text selected (see `caret`). */
  editing?: NuiBool;
  /** Several lines: the text wraps and keeps its line breaks; Enter adds a line and Ctrl Enter (Cmd Enter on a Mac) commits. Default `false`: one line, where Enter commits. */
  multiline?: NuiBool;
  /** A single line that wraps instead of being cut with an ellipsis (a card title over two lines). Its field is a textarea where Enter still commits and a line break becomes a space. `multiline` implies it. */
  wrap?: NuiBool;
  /** The box takes its text's width (free text on the board, a label on a line), never wider than its container. Default: the container's width. */
  fit?: NuiBool;
  /** Where the caret goes when editing starts: `'select'` selects the whole text (the default), `'end'` puts the caret after it, `'start'` before it. */
  caret?: 'select' | 'end' | 'start';
  /** The longest text kept, a whole number from 1 to 100,000. Default 500 for a single line, 20,000 for multiline. The field stops at it and the committed text is cut at it. */
  maxLength?: NuiNumberish;
  /** A single line left empty commits `''` instead of canceling. Multiline text may always be emptied. */
  allowEmpty?: NuiBool;
  /** Shown in `subtle-foreground` while the text is empty, in the drawn text and in the field ("Untitled"). */
  placeholder?: string;
  /** The field's accessible name while editing ("Board name"). Default the placeholder, else "Text". */
  label?: string;
  /** Never edited: `editing` is ignored and no request is made. */
  readOnly?: NuiBool;
  /** With `onEditRequest`, the text is a Tab stop (`role="button"`, `aria-keyshortcuts="Enter F2"`) that asks to edit on Enter or F2. `false` when the host's own row or item is the Tab stop and calls its `onEditRequest` from its own keys (`Nui.utils.editKey`); a double click still asks. Default `true`. */
  focusable?: boolean | 'false';
  /** No editing edge of its own: the host's item draws the editing frame around its whole box (a sticky, a table cell). Default `false`: a 1px `selection` outline `--nui-inline-text-edge-offset` (`space-0-5`) outside the box, which moves nothing. */
  bare?: NuiBool;
  /** Called with the committed text: Enter (Ctrl Enter or Cmd Enter in multiline text) or leaving the field. Not called during an input method's composition, and once per session. */
  onCommit?: (value: string) => void;
  /** Called on Escape, and when a single line is left empty without `allowEmpty`. */
  onCancel?: () => void;
  /** Called on a double click, F2 or Enter on the text. The host decides, and sets `editing`. */
  onEditRequest?: () => void;
  /** Called with the field's text as typed, on every input, for a live preview. */
  onChange?: (value: string) => void;
  /** Called first for every key on the text and on the field; calling `preventDefault` keeps InlineText's own handling out. */
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>;
  /** Called first on a double click; calling `preventDefault` keeps the edit request out. */
  onDoubleClick?: React.MouseEventHandler<HTMLElement>;
  /** The text, when `value` is absent. */
  children?: string | number | Array<string | number>;
}
export declare function InlineText(props: InlineTextProps): React.ReactElement;


// ---- 30-surfaces ----
// ---- 30-surfaces: Surface, Card, OptionCard, Notice, Menu, CommandPalette, Toast, BoardCard, ListRow, List, OptionCardGroup, CardGrid ----
// NuiTone and NuiCommonProps are declared in 10-actions, Platform in 00-core. Icons are kit icon
// names (Material Symbols, ICONS.md) or registered `ms:` names, drawn plain (no chip) and sized
// by name; `'none'` or `false` draws no icon and no gap. Shortcuts read in Windows words
// ("Ctrl K") unless `platform` is `'macos'`.
// Slots (SPEC.md section 4): every node prop below can also be filled by children, by a
// `Nui.Slot name="<prop>"` child or by any child carrying `slot="<prop>"`, so canvas markup can
// write it. Card: title, description, action, footer. OptionCard: title, description, badge,
// trailing, detail. Notice: title, action, attached. CommandPalette: filters, status, empty. Toast: title,
// description, action, actions. BoardCard: title, meta. ListRow: title, description, meta,
// result, status, media, actions. List and CardGrid: empty. The prop wins over its slot. The
// whitespace canvas markup leaves between slot children is no title, body or message.

/** Whether a component's secondary controls wait for hover or focus (`'hover'`) or are always on show. */
export type NuiReveal = 'hover' | 'always';

export interface SurfaceProps extends NuiCommonProps {
  /** Which layer of the surface stack this is. `lifted` is a panel on the app ground (board, inspector, content page); `card` an item on a panel or the canvas; `glass` a control floating over the canvas; `glass-strong` glass that carries reading text; `muted` a quiet fill inside a card; `outline` a hairline box; `popover` a menu-like overlay. Default `'lifted'`. */
  variant?: 'lifted' | 'card' | 'glass' | 'glass-strong' | 'muted' | 'outline' | 'popover';
  /** Corner radius token. Defaults to the variant's own: `2xl` (18) for `lifted` and `glass-strong`, `xl` (14) for the rest. */
  radius?: '2xl' | 'xl' | 'lg';
  /** Inner padding as a step of the spacing scale: `'4'` is `space-4` (16px). Numbers are accepted. Default `'0'`. */
  padding?: '0' | '2' | '3' | '4' | '5' | '6' | 0 | 2 | 3 | 4 | 5 | 6;
  /** The element to render, so a panel can be a landmark. Default `'div'`. */
  as?: 'div' | 'section' | 'aside' | 'main' | 'nav';
  /** The content of the surface. */
  children?: React.ReactNode;
}
export declare function Surface(props: SurfaceProps): React.ReactElement;

/** @deprecated `signal` draws `assistant`; write `'assistant'`. */
export type NuiDeprecatedSignal = 'signal';

/** One meta chip: an object, or a string `"icon:label"` such as `"link:2"`. A prefix that is not a kit icon stays part of the text (`"Total: $1,117.00"`). */
export type NuiMetaItem = string | { icon?: string; label?: React.ReactNode };

export interface CardProps extends Omit<NuiCommonProps, 'title'> {
  /** The card title, in `text-heading`. Clamped to two lines. */
  title?: React.ReactNode;
  /** A short muted description under the title, in `text-small`. */
  description?: React.ReactNode;
  /** A kit icon name, drawn plain at `md` (18) before the title, centered on its first line, `leading-gap` (12) from it. No icon, and no gap, when absent, `'none'` or `false`. */
  icon?: string | false;
  /** Colors the icon (`tone-<tone>-fg`). Without it, or with `'neutral'`, the icon is `muted-foreground`. */
  tone?: NuiTone;
  /** Top-right content: a node (usually a ghost `icon-sm` Button), or a string, which becomes a small ghost Button. A control (a string, a Button, a button or a link with an href) shows on hover or focus unless `reveal` is `'always'`; any other node stays on show. An object that only looks like an element (no type React can draw) is drawn as nothing. */
  action?: React.ReactNode;
  /** `'hover'` hides the action until the card is hovered, focused or selected (it keeps its place and its Tab stop); `'always'` shows it at rest. Default `'hover'`. */
  reveal?: NuiReveal;
  /** Meta chips in the footer (ref3's counts): a list of `{ icon, label }` or `"icon:label"` strings, a JSON array, or a string split on `"|"` only (`"list:3 rows|sigma:1,512"`). A comma never splits a chip, so a grouped number stays whole. At most 12. */
  meta?: NuiMetaItem[] | string;
  /** Footer content after the meta chips, under an inset hairline. A string is drawn in `text-caption`. */
  footer?: React.ReactNode;
  /** Selected: a 1px `selection` edge (the border and a 1px `selection` shadow, so it reads as 2) plus the `selection-halo`. */
  selected?: boolean | 'true' | 'false';
  /** Hover lifts the card (`border-strong`, `shadow-card-hover`), and the title becomes a real button stretched over the whole card, so the card is focusable and opens with a click anywhere, Enter or Space. Without a title the card itself takes focus (`role="button"` when it holds no action). */
  interactive?: boolean | 'true' | 'false';
  /** Body content between the description and the footer, in `text-body`. */
  children?: React.ReactNode;
  /** Click handler for an interactive card. A click on the action does not run it. */
  onClick?: React.MouseEventHandler<HTMLDivElement>;
}
export declare function Card(props: CardProps): React.ReactElement;

export interface OptionCardProps extends Omit<NuiCommonProps, 'title'> {
  /** The option's name, in `text-heading` (children are used when it is absent). */
  title?: React.ReactNode;
  /** One line that says what choosing it does, in `text-small` muted. */
  description?: React.ReactNode;
  /** A kit icon name, drawn plain at `md` (18) on the title's line, `leading-gap` (12) before the title, when there is no thumbnail. No icon, and no gap, when absent, `'none'` or `false`. */
  icon?: string | false;
  /** Colors the icon (`tone-<tone>-fg`). Without it, or with `'neutral'`, the icon is `muted-foreground`. */
  tone?: NuiTone;
  /** A 48px gradient made from two tones (ref7's model thumbnails). `ink` is a dark pane in both themes. Default `'none'`. */
  thumbnail?: 'none' | 'sunrise' | 'ocean' | 'meadow' | 'dusk' | 'ink';
  /** A small signal badge after the title, such as "New". A node is used as given. */
  badge?: React.ReactNode;
  /** The chosen option: a 1px `selection` edge, the `selection-halo` and `aria-checked="true"`. As a child of OptionCardGroup it is the group's starting choice when the group has no `value` and no `defaultValue`. */
  selected?: boolean | 'true' | 'false';
  /** Dims the card and disables its radio button. */
  disabled?: boolean | 'true' | 'false';
  /** Content at the right edge, outside the radio button (a Badge, a caption). A string is drawn in `text-small` muted. It keeps its own width up to 35% of the card, so a long title is shortened first. */
  trailing?: React.ReactNode;
  /** Shows a close button at the right. A function is its click handler; `"true"` from static markup shows the button alone. */
  onDismiss?: (() => void) | boolean | 'true' | 'false';
  /** Accessible name of the close button. Default `'Dismiss'`. */
  dismissLabel?: string;
  /** Click handler on the card (choosing it). A click on the close button runs `onDismiss` only, never this. */
  onClick?: React.MouseEventHandler<HTMLDivElement>;
  /** As a child of OptionCardGroup: what `onValueChange` reports. A card alone does not read it. */
  value?: string;
  /** As a child of OptionCardGroup: the content drawn under the grid while this card is chosen (also a `detail` slot). A card alone does not draw it. */
  detail?: React.ReactNode;
  children?: React.ReactNode;
}
export declare function OptionCard(props: OptionCardProps): React.ReactElement;

export interface NoticeProps extends Omit<NuiCommonProps, 'title'> {
  /** Color and meaning. Default `'info'` (ref6's blue strip). `assistant` is the board agent's strip (`assistant-soft`, `assistant`). `danger` renders `role="alert"`; the rest `role="status"`. */
  tone?: 'info' | 'assistant' | 'success' | 'warning' | 'danger' | NuiDeprecatedSignal;
  /** A kit icon name before the text, or `true` for the tone's own icon (info, assistant, circle-check, triangle-alert, circle-alert). Drawn plain at `md` (18), centered on the first line, `leading-gap` (12) from the text. No icon by default; `'none'` or `false` draws none. */
  icon?: string | boolean;
  /** The main line, in `text-body-medium`. */
  title?: React.ReactNode;
  /** Trailing action: a string becomes a link-style Button in the notice's color; a node is used as given, except that a `link` Button (given here or as a `slot="action"` child) also takes the notice's color. */
  action?: React.ReactNode;
  /** Click handler for a string action. */
  onAction?: React.MouseEventHandler<HTMLButtonElement>;
  /** The card the strip tucks under (ref7: the model card above "New model available"). A React element is used as given; an object of OptionCard props, the same object as a JSON string (static markup), or a plain string (the card's title) draws an OptionCard. Only OptionCard's own props are read; an object with no title or description draws no card. */
  attached?: React.ReactNode | Pick<OptionCardProps, 'title' | 'description' | 'icon' | 'tone' | 'thumbnail' | 'badge' | 'selected' | 'trailing' | 'onDismiss' | 'dismissLabel' | 'disabled'> | string;
  /** The message. With a title it is a second line in `text-small` (the strip is 68 high); alone it is the main line, in `text-body` (48 high, `control-xl`). */
  children?: React.ReactNode;
  /** Click handler on the notice. A click on its action, or on the attached card's close button, does not run it. */
  onClick?: React.MouseEventHandler<HTMLDivElement>;
}
export declare function Notice(props: NoticeProps): React.ReactElement;

/** One menu row. A string is an item; `"-"` or `"---"` is a separator. */
export type NuiMenuItem =
  | string
  | {
      /** Row text, in `text-body-medium` (`text-label` at size `sm`). */
      label?: React.ReactNode;
      /** An Avatar 24 in the icon column, at both sizes; it wins over `icon` and `tone`. Every row of the menu then keeps a 24 column (`chip-sm`), empty where it has no avatar. */
      avatar?: NuiPerson;
      /** A second line under the label, `text-caption` `muted-foreground`, one line with an ellipsis; the row grows to `control-xl` (48) and names it as its `aria-describedby`. Not drawn at size `sm`. Bidi embeddings and overrides are dropped from a string. */
      description?: React.ReactNode;
      /** A kit icon name before the label, drawn plain at the menu's icon size (`md` 18; `sm` 16 at size `sm`), muted, `leading-gap` (12) from the label. Every row keeps the icon column, empty where it has no icon, so the labels align; `'none'` or `false` is no icon. */
      icon?: string | false;
      /** Colors the icon (`tone-<tone>-fg`; `'neutral'` is muted, as no tone is). It never changes the icon's size or the column. */
      tone?: NuiTone;
      /** Shortcut, at the right and set as `aria-keyshortcuts`. Written in Windows words: `"Ctrl Shift T"`, `"Alt F4"`, `"Shift PageUp"`, or `"Mod D"` for the platform's main modifier; or the keys as a list, `["Ctrl", "Shift", "T"]` (entries that are not visible text are left out, at most 8 keys of 24 characters). Drawn as the menu's `shortcuts` says: text in `text-caption` `muted-foreground` by default ("Ctrl + Shift + T" on Windows, "⇧⌘T" on macOS, PageUp and PageDown as "PgUp" and "PgDn" on Windows), or `sm` key caps. The label is shortened before the shortcut is. */
      kbd?: string | string[];
      /** Muted text at the right in `text-caption`, such as a value or a board's project. */
      hint?: React.ReactNode;
      /** On or chosen. A checkbox row shows a `check` in `selection` in the check column; a radio row fills its ring at the row's end with a `selection` dot; a switch row's Switch `sm` is on. Setting it on a row with no `type` makes a checkbox row. */
      checked?: boolean | 'true' | 'false';
      /** The highlighted row, drawn with the `accent` fill, and the menu's Tab stop. In a submenu drawn open, its highlighted row. */
      active?: boolean | 'true' | 'false';
      /** Destructive action, in `destructive`. */
      danger?: boolean | 'true' | 'false';
      /** Drawn in `subtle-foreground` (the disabled text color), every part of it; skipped by the arrow keys and not chosen by a click. */
      disabled?: boolean | 'true' | 'false';
      /** Label in DM Mono, `text-mono` (variables, units). */
      mono?: boolean | 'true' | 'false';
      /** Row kind. `radio` rows next to each other form one choice (a `role="group"` of their own outside a labeled group), each with a ring at its end (`menuitemradio`). `switch` is a setting (`menuitemcheckbox`) with a Switch `sm` at its end; turning it on or off does not close the menu. A submenu row takes an `icon` like any row. Default `'item'`, `'submenu'` when `items` is set, `'checkbox'` when `checked` is set. */
      type?: 'item' | 'separator' | 'label' | 'checkbox' | 'radio' | 'switch' | 'submenu';
      /** A submenu's own rows (an array, a JSON string or a pipe string), read like the menu's. A submenu with no rows is drawn disabled. */
      items?: NuiMenuItem[] | string;
      /** Draws this submenu open, as a mockup needs it. Only the first open submenu at each level is drawn open. */
      open?: boolean | 'true' | 'false';
      /** The side this submenu opens on, overriding the menu's `submenuSide`. */
      side?: 'end' | 'start';
      /** This submenu's width in px (120 to 640): a number or a string of pixels (`"200"`, `"200px"`); `"50%"` or `"20rem"` is ignored. It is also the width of the submenus inside it. Default: the width of the menu it opens from. */
      width?: number | string;
      /** What `onSelect` reports for this row. Default: the label's text. */
      value?: string;
      /** Called when this row is chosen, before the menu's own `onSelect`. */
      onSelect?: (value: string, detail: NuiMenuSelectDetail) => void;
      /** Custom content drawn in the label's place, its parts on one line `space-2` apart (a Badge beside a name, say). The `label` still names the row (`aria-label`) and leads its typeahead letter; with no label the content is the label. Menu.Item's `row` slot fills it. */
      content?: React.ReactNode;
      /** Extra class names for the row, after `nui-menu__item` (Class passthrough). */
      className?: string;
      /** Extra class names for the row, after `className` (the canvas's attribute). */
      class?: string;
      /** Inline styles for the row. */
      style?: React.CSSProperties;
    };

/** What a menu reports when a row is chosen. */
export interface NuiMenuSelectDetail {
  /** The row's label text. */
  label: string;
  /** The row's kind. */
  type: 'item' | 'checkbox' | 'radio' | 'switch';
  /** The row's position, the index at each level joined by dots (`"2.5.1"`: View, Interface size, Large). */
  path: string;
  /** For checkbox, radio and switch rows: the row's new state. */
  checked?: boolean;
}

export interface MenuProps extends NuiCommonProps {
  /** The rows: an array, a JSON string or a string split on `"|"` only (a comma stays in its row, so `"Copy ¥56,340.00"` is one row). At most 100 rows in one menu, 400 in the menu and its submenus together, and 4 levels of submenu. A `label` row opens a `role="group"` named by it, which runs to the next label or separator. */
  items?: NuiMenuItem[] | string;
  /** `default` rows are `control-md` (36); `sm` rows are `control-sm` (32) in `text-label` with `sm` icons and `radius-md`, for the inline autocomplete and the mono menus. Default `'default'`. */
  size?: 'default' | 'sm';
  /** Width in px (120 to 640): a number or a string of pixels (`"288"`, `"288px"`); a percentage, `rem` or other text is ignored. Default `menu-width`, 280, which holds a three-key shortcut beside a short label. */
  width?: number | string;
  /** `popover` is the solid menu; `glass` the frosted one for menus opened over the canvas. Default `'popover'`. */
  variant?: 'popover' | 'glass';
  /** How shortcuts read: words on `'windows'` (Ctrl, Shift, Alt), Apple's glyphs on `'macos'`. Default `'windows'`. */
  platform?: Platform;
  /** How the rows' shortcuts are drawn: `'text'` as Windows and macOS menus write them, in `text-caption` `muted-foreground` at the row's end ("Ctrl + C", "⇧⌘C"); `'caps'` as `sm` key caps (Kbd). Default `'text'` since drop 4. */
  shortcuts?: 'text' | 'caps';
  /** The side submenus open on, in the reading direction: `end` is right in a left-to-right page. A submenu with no room there opens on the other side. Default `'end'`. */
  submenuSide?: 'end' | 'start';
  /** Called with the chosen row's value, for every row chosen by click, Enter or Space. Checkbox, radio and switch rows toggle themselves first. */
  onSelect?: (value: string, detail: NuiMenuSelectDetail) => void;
  /** Called when the menu should close: `'select'` after a choice (not after a switch row, which keeps the menu open), `'escape'` for Escape in the menu itself, `'tab'` when Tab leaves it. An anchored menu also reports `'outside'` and `'blur'`. A menu opened `at` a point also reports `'outside'` (a pointer down outside it), `'blur'` (the window loses focus), `'scroll'` (any ancestor scrolls) and `'resize'`. The host owns the open state and removes the menu. */
  onClose?: (reason: 'select' | 'escape' | 'tab' | 'outside' | 'blur' | 'scroll' | 'resize') => void;
  /** Opens the menu at a point in viewport pixels (a context menu): `{ x, y }`, or `"x,y"` from markup (at most 64 characters). The menu is `position: fixed` with its top-left corner there (top-right in a right-to-left document), flips to the other side of the point at the viewport's edge less `space-2`, is clamped inside it, and is capped to scroll when taller than the room. The first row takes focus, and focus returns where it was when the menu goes. A point that is not two finite numbers draws the menu in place. With `anchorFrame`, the point is measured from that container instead of the viewport. */
  at?: { x: number; y: number } | string;
  /** Moves focus into the menu when it mounts: to the highlighted row of the deepest submenu drawn open, else to its first row. For a menu opened from the keyboard (F10 then Enter, Alt F). Default `false`, except for a menu opened `at` a point, which takes focus unless this is `false`. `false` keeps any open menu (at a point, anchored, or in place) from taking the page's focus, for static mockups; it then also leaves focus where it was when the menu closes. */
  autoFocus?: boolean | 'true' | 'false';
  /** The submenus to draw open, as a path: `"view/grid"` (or `["view", "grid"]`), up to three levels. Each part names a submenu row by its value (`"view.grid"`), the last part of its value after a dot (`"grid"`), or its label, ignoring case and invisible characters. The path wins over `open` on the rows; a part that names nothing (or a disabled submenu) stops it there. A first part that names no top-level submenu names the first submenu below it that it does, with the submenus above it (`"grid"` opens View, then Grid, in the board preset). */
  open?: string | string[];
  /** Rows written as children, read after `items`: `Nui.Menu.Item`, `Nui.Menu.Separator` and `Nui.Menu.Label`, each drawn exactly as the same row in `items` is, inside the canvas host that held it so the canvas can select it. Rows in a branch (`sc-if`) or a repeat (`sc-for`) are read through it; a closed branch's rows are not drawn. Other children are not drawn. */
  children?: React.ReactNode;
  /** Accessible name of the menu (`aria-label`). */
  label?: string;
  /** What the menu opens against: a DOM element, an element's id, or a rect `{ x, y, width, height }` in viewport pixels (or its JSON from markup). The menu is `position: fixed`, `space-2` from the anchor on the `placement` side, measured before the first paint and on every scroll and resize; it flips to the other side when it does not fit and the other side has more room, and is clamped inside the viewport less `space-2`. A string matching `--name` is a CSS anchor name, placed by CSS anchor positioning. An anchored menu also reports `'outside'` (a press outside the menu and its opener) and `'blur'` to `onClose`. Ignored when `at` gives a point. An id is found after layout and kept found (drop 4): when the element mounts after the menu (a part a host draws into a slot), moves, is replaced or resized, and when the window resizes or anything scrolls; until it is placed (and on a server) the menu draws nothing (`data-anchor-state="pending"`, hidden, out of the flow, taking no press, never at 0, 0), and a menu with `autoFocus` takes focus once it is placed. A value that is not an anchor at all (text with a space, a rect that is not four finite numbers) draws the menu in place. */
  anchor?: HTMLElement | string | { x: number; y: number; width: number; height: number };
  /** What a rect anchor is measured from (drop 4): `'parent'`, the overlay's nearest ancestor that draws a box (a canvas host is passed over: the canvas's `sc-host-x` wrapper, drawn `display: contents` or as a box, and `sc-if`, `sc-for`, `dc-import` and `x-import`), or an element's id, so a static mockup can place it inside its artboard rather than the window. The rect's `x` and `y` are then from the frame's inside top-left corner; it follows the frame when the frame moves, and draws nothing until the frame is laid out. Absent, `'viewport'` or anything else: the viewport, as before. Ignored for an element or an id anchor. With `at`, the point is measured from the same frame (a right-click mockup inside its artboard): the menu draws nothing until the frame is laid out, follows it when it moves, and takes focus once placed. */
  anchorFrame?: NuiAnchorFrame;
  /** Where an anchored menu opens: under the anchor lined up with its start (`bottom-start`, the default) or end (`bottom-end`), above it (`top-start`, `top-end`), or beside it from its top (`right-start`, `left-start`). In a right-to-left page start and end mirror, and `right-start` opens to the left. An unknown value reads as `bottom-start`. */
  placement?: 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end' | 'right-start' | 'left-start';
}
export declare function Menu(props: MenuProps): React.ReactElement;
export declare namespace Menu {
  /** How `at` is read: `{ x, y }` with finite numbers (or numeric strings), or `"x,y"`; null for anything else. Own properties only. */
  function point(value: unknown): { x: number; y: number } | null;
  /** Where a menu of size `w` by `h` opened at `pt` goes in a `vw` by `vh` viewport with margin `m`: flipped at an edge, clamped inside, and `maxHeight` set when it is taller than the room. */
  function place(pt: { x: number; y: number }, w: number, h: number, vw: number, vh: number, m: number, rtl?: boolean): { left: number; top: number; maxHeight: number | null };
  /** The inline style an anchored menu of width `w` draws before it is measured (a server render): fixed, `space-2` from the rect on the placement's side, a top placement lifted by its own height, the left edge clamped inside the viewport less `space-2`. Null when `anchor` is not a finite rect. */
  function anchorStyle(anchor: unknown, placement?: string, w?: number): React.CSSProperties | null;
  /** What an `anchor` prop names: `'element'`, `'id'`, `'rect'`, `'css'` (a CSS anchor name), or `''` for nothing usable. Never throws. */
  function anchorKind(anchor: unknown): 'element' | 'id' | 'rect' | 'css' | '';
  /** A shortcut as a menu writes it: `"Ctrl + Alt + Shift + C"` and `"Shift + PgUp"` on Windows, `"⌥⇧⌘C"` and `"⇧⇞"` on macOS (modifiers in Apple's order, control, option, shift, command). `''` when nothing in it is a key. Never throws. */
  function shortcutText(kbd: unknown, platform?: Platform): string;
  /** A row written as a child (menus as markup). Read by its Menu into the row object `items` takes and drawn exactly as that row; alone it draws a one-row Menu. */
  const Item: ((props: MenuItemProps) => React.ReactElement) & { nuiMenuRow: 'item' };
  /** A separator written as a child. Alone it draws the separator's own element. */
  const Separator: ((props: MenuSeparatorProps) => React.ReactElement) & { nuiMenuRow: 'separator' };
  /** A group label written as a child: it opens a `role="group"` named by it, to the next label or separator. Alone it draws the label's own element. */
  const Label: ((props: MenuLabelProps) => React.ReactElement) & { nuiMenuRow: 'label' };
  /** The rows among children (Menu.Item, Menu.Separator, Menu.Label, read through the canvas's hosts) as the row objects `items` takes. Never throws; at most 2,000 children are read. */
  function rowsOf(children: React.ReactNode): Exclude<NuiMenuItem, string>[];
  /** Marks the submenus an open path names as open (and the others on those levels as closed), in place, and returns `items`, as the Menu's `open` prop does. */
  function openPath<T>(items: T, path: string | string[]): T;
  /** Preset builders: plain functions that return a menu's `items` for the app's modules to start from. They hold no state and run nothing; a choice reaches `onSelect` with the row's value, named as commands are. */
  const presets: {
    /** The block context menu, matched to the reference whiteboard brief, with the keys the board binds (repo ADR-0077); Mod is Ctrl on Windows and ⌘ on macOS, and a row the board binds no key to shows none: Copy (Mod C), Copy link (no key), Copy as image (Mod Shift C), Duplicate (Mod D), Delete (Delete; ⌫ on macOS); Ask an agent (no key); Arrange (Bring forward Shift PgUp, Bring to front PgUp, Send backward Shift PgDn, Send to back PgDn), Export as (PNG image, SVG, PDF, Markdown, CSV for a table, JSON Canvas); Link to (no key), Lock (Mod Shift L), Create frame (F). Values `block.copy`, `block.copy-link`, `block.copy-image`, `block.duplicate`, `block.delete`, `block.ask-ai`, `block.bring-forward`, `block.bring-front`, `block.send-backward`, `block.send-back`, `block.export.png`, `block.export.svg`, `block.export.pdf`, `block.export.markdown`, `block.export.csv`, `block.export.json-canvas`, `block.link-to`, `block.lock`, `block.create-frame`. */
    block(state?: NuiBlockMenuState): NuiMenuItem[];
    /** The board menu the board bar's More button opens: five submenus (Board, Edit, View, Preferences, Accessibility) with an icon on every row, settings as switch rows and choices as radio rows. Values `board.rename`, `board.duplicate`, `board.move`, `board.history`, `board.export.markdown`, `board.export.json-canvas`, `board.export.image`, `board.export.pdf`, `board.reveal`, `board.settings`, `board.delete`; `edit.undo`, `edit.redo`, `edit.cut`, `edit.copy`, `edit.paste`, `edit.duplicate`, `edit.select-all`, `edit.find`; `view.grid.none`, `view.grid.lines`, `view.grid.dots`, `view.snap`, `view.cursors`, `view.comments`, `view.scrollbars`, `view.dimensions`, `view.undo-controls`, `view.minimap`, `view.connectors`, `view.fullscreen`; `preferences.theme.light`, `preferences.theme.dark`, `preferences.theme.system`, `preferences.wheel.zoom`, `preferences.wheel.pan`, `preferences.solve-inline`, `preferences.open-at-fit`; `accessibility.reduce-motion`, `accessibility.strong-focus`, `accessibility.larger-text`, `accessibility.shortcuts`. */
    board(state?: NuiBoardMenuState): NuiMenuItem[];
  };
}

/** What the block context menu preset reads. Own fields only; anything else is the default. */
export interface NuiBlockMenuState {
  /** How the shortcuts read. Default `'windows'`. */
  platform?: Platform;
  /** The block is locked: the row reads "Unlock". */
  locked?: NuiBool;
  /** The block is a table, so Export as offers CSV. [false] */
  csv?: NuiBool;
  /** @deprecated No longer read: the Scale to original size row it governed left the menu with the reference whiteboard brief (drop 4b). Kept so a caller that still passes it compiles; it changes nothing. */
  scalable?: NuiBool;
  /** Values of rows to draw disabled: a list or `"block.copy-link|block.ask-ai"`. At most 100. */
  disabled?: string[] | string;
  /** A submenu to draw open, as the Menu's `open` path: `"arrange"` or `"export"`. */
  open?: string | string[];
}

/** A menu row written as a child of Menu (menus as markup). Every field reads as the same field of a row in `items`; `shortcut` and `kind` are the markup names of `kbd` and `type`. */
export interface MenuItemProps extends NuiBaseProps {
  /** Row text. Without it, the item's text children are the label (line breaks and indents collapsed). */
  label?: React.ReactNode;
  /** A kit icon name before the label. */
  icon?: string | false;
  /** Colors the icon. */
  tone?: NuiTone;
  /** An Avatar 24 in the icon column. */
  avatar?: NuiPerson;
  /** A second line under the label. */
  description?: React.ReactNode;
  /** The shortcut at the row's end, written in Windows words (`"Mod C"`, `"Mod Shift ]"`). `kbd` is read when it is absent. */
  shortcut?: string | string[];
  /** The same as `shortcut`. */
  kbd?: string | string[];
  /** Muted text at the right. */
  hint?: React.ReactNode;
  /** On or chosen (a switch, a radio, a checkbox row). */
  checked?: NuiBool;
  /** The highlighted row. */
  active?: NuiBool;
  /** Destructive action. */
  danger?: NuiBool;
  /** Drawn disabled and skipped by the keys. */
  disabled?: NuiBool;
  /** Label in DM Mono. */
  mono?: NuiBool;
  /** The row's kind: `button` (a plain row, or a submenu when it holds rows), `switch`, `radio` or `checkbox`. Absent, it reads as a row in `items` with no `type`: a submenu when it holds rows, a checkbox when `checked` is set. `type` is read when it is absent. */
  kind?: 'button' | 'switch' | 'radio' | 'checkbox';
  /** The same as `kind`, with the data form's names. */
  type?: 'item' | 'checkbox' | 'radio' | 'switch' | 'submenu';
  /** Draws this submenu open. */
  open?: NuiBool;
  /** The side this submenu opens on. */
  side?: 'end' | 'start';
  /** This submenu's width in px (120 to 640). */
  width?: number | string;
  /** What `onSelect` reports. Default the label's text. */
  value?: string;
  /** Read as `value` when `value` is absent, as in `items`. */
  id?: string;
  /** A submenu's rows as data, when it holds no row children. */
  items?: NuiMenuItem[] | string;
  /** Called when this row is chosen, before the menu's own `onSelect`. */
  onSelect?: (value: string, detail: NuiMenuSelectDetail) => void;
  /** Custom content in the label's place (as `content` in `items`). Also a child: a Slot named `row`, or an element with `slot="row"`. */
  row?: React.ReactNode;
  /** The same as `row`. */
  content?: React.ReactNode;
  /** Inline styles for the row. */
  style?: React.CSSProperties;
  /** The label as text, Menu.Item, Menu.Separator and Menu.Label rows (a submenu), and a `row` slot. */
  children?: React.ReactNode;
}

/** A separator written as a child of Menu. */
export interface MenuSeparatorProps extends NuiBaseProps {
  /** Inline styles for the separator. */
  style?: React.CSSProperties;
}

/** A group label written as a child of Menu. */
export interface MenuLabelProps extends NuiBaseProps {
  /** The label. Without it, the text children are. */
  label?: React.ReactNode;
  /** Inline styles for the label. */
  style?: React.CSSProperties;
  /** The label as text. */
  children?: React.ReactNode;
}

/** What the board menu preset reads. Own fields only; anything else is the default (in brackets). */
export interface NuiBoardMenuState {
  /** How the shortcuts read, and "Show in Finder" for "Show in File Explorer" on macOS. Default `'windows'`. */
  platform?: Platform;
  /** The canvas grid. Default `'lines'`. */
  grid?: 'none' | 'lines' | 'dots';
  /** [false] */
  snap?: NuiBool;
  /** Show collaborators' cursors [true]. */
  cursors?: NuiBool;
  /** Comments on board [true]. */
  comments?: NuiBool;
  /** Scroll bars [false]. */
  scrollbars?: NuiBool;
  /** Object dimensions [false]. */
  dimensions?: NuiBool;
  /** Undo and redo controls [true]. */
  undoControls?: NuiBool;
  /** Minimap [false]. */
  minimap?: NuiBool;
  /** Connectors [true]. */
  connectors?: NuiBool;
  /** In full screen: the row reads "Exit full screen". [false] */
  fullscreen?: NuiBool;
  /** Default `'system'`. */
  theme?: 'light' | 'dark' | 'system';
  /** What the scroll wheel does. Default `'zoom'`. */
  wheel?: 'zoom' | 'pan';
  /** Show Solve results inline [true]. */
  solveInline?: NuiBool;
  /** Open new boards at fit [true]. */
  openAtFit?: NuiBool;
  /** Reduce motion [false]. */
  reduceMotion?: NuiBool;
  /** Stronger focus outlines [false]. */
  strongFocus?: NuiBool;
  /** Larger text on the board [false]. */
  largerText?: NuiBool;
  /** Undo is possible [true]; Undo is disabled otherwise. */
  canUndo?: NuiBool;
  /** Redo is possible [true]. */
  canRedo?: NuiBool;
  /** Something is on the clipboard [true]; Paste is disabled otherwise. */
  canPaste?: NuiBool;
  /** Something is selected [true]; Cut, Copy and Duplicate are disabled otherwise. */
  hasSelection?: NuiBool;
  /** Values of rows to draw disabled: a list or `"board.delete|edit.paste"`. At most 100. */
  disabled?: string[] | string;
  /** The submenus to draw open, as the Menu's `open` path: `"view/grid"`, `"board/export"`, `"accessibility"`, or one word for a submenu below the top level (`"grid"`, `"export"`), up to three levels. BoardBar and TitleBar pass `menuState` here, so a screen opens a submenu and keeps the bar's `command` wiring. */
  open?: string | string[];
}

/** One palette result. A string is a label. */
export type NuiCommandItem =
  | string
  | {
      /** A kit icon name, drawn plain at `md` (18), muted, `leading-gap` (12) from the label. A tone with no icon draws `dot`. A row with no icon keeps an empty `icon-md` slot when other rows have icons; `'none'` or `false` is no icon. */
      icon?: string | false;
      /** Colors the icon (`tone-<tone>-fg`; `'neutral'` is muted, as no tone is). With no icon given it shows `dot`; with `icon: 'none'` or `false` it draws nothing. */
      tone?: NuiTone;
      /** Result text, in `text-body-medium`; the part matching the query is drawn heavier. */
      label?: React.ReactNode;
      /** A Solve expression shown highlighted in DM Mono instead of the label (a matching line). */
      expr?: string;
      /** Muted text at the right, such as "Trip budget · Planning". */
      hint?: React.ReactNode;
      /** Shortcut key caps at the right, in Windows words: `"Ctrl J"`, or `"Mod J"` for the platform's main modifier; or the keys as a list, `["Ctrl", "J"]`. Also set as the option's `aria-keyshortcuts`. */
      kbd?: string | string[];
      /** The option the keyboard is on, the list's selected option (`aria-selected`): drawn as a selection, `selection-soft` with a `selection` marker at its start. Default: the first option. */
      active?: boolean | 'true' | 'false';
      /** A Solve result, in `text-mono-medium` and the `result` color, such as "$785.00". When a row is crowded the label is shortened first; the result is cut only past 40% of the row. */
      result?: React.ReactNode;
    };

export interface NuiCommandGroup {
  /** Group heading, in `text-group-label`. */
  label?: React.ReactNode;
  /** The group's results: an array, a JSON string or a string split on `"|"` only (a comma stays in its result). */
  items: NuiCommandItem[] | string;
}

export interface CommandPaletteProps extends NuiCommonProps {
  /** The text in the search field (shown as typed; uncontrolled). */
  query?: string;
  /** Placeholder of the empty search field. Default `'Search notes, boards and commands'`. */
  placeholder?: string;
  /** Result groups. A bare item at the top level (an object or a string) joins an unlabeled group, so a pipe string such as `"Planning|Budget"` is a list of results (split on `"|"` only, never on a comma). At most 20 groups and 100 results. */
  groups?: Array<NuiCommandGroup | NuiCommandItem> | string;
  /** Shows the footer of key hints (Move, Open, Ask an agent). Default `true`. */
  footer?: boolean | 'true' | 'false';
  /** Width in px (320 to 1200): a number or a string of pixels; a percentage, `rem` or other text is ignored. Default `palette-width`, 640, and never wider than its container. */
  width?: number | string;
  /** How the result shortcuts and the footer read: `'windows'` shows Ctrl and Enter, `'macos'` shows ⌘ and ↩. Default `'windows'`. */
  platform?: Platform;
  /** Accessible name of the dialog. Default `'Command palette'`. */
  label?: string;
  /** FilterChips under the search row (where, what, who, when): nodes, or FilterChip props as a list, a JSON string or `"What|When"`. At most 8, in a `role="group"` named "Filters", `space-2` apart and wrapping, with a hairline under them. Own properties only. */
  filters?: React.ReactNode | FilterChipProps[] | string;
  /** A quiet line above the results ("Still indexing: results may be incomplete", "Showing results for receive"): `text-caption` `muted-foreground` after `info` `xs`, `role="status"`. */
  status?: React.ReactNode;
  /** Drawn in place of the results when there are none: an EmptyState with the `search` icon. A string is its title; an object (or the same object as a JSON string from markup) adds a description and one action, a `link` Button unless it names another variant. Replaces the "No results for" line. */
  empty?: React.ReactNode | { title?: string; description?: string; action?: NuiAction };
  /** Called with the empty state's action value. */
  onEmptyAction?: (value: string) => void;
  /** Extra content under the results. `CommandPalette.Group`, `.Item` and `.Filter` children are read as parts instead (after `groups` and `filters`), each drawn exactly as the same group, result or chip in data, inside the canvas host that held it so the canvas can select it. */
  children?: React.ReactNode;
}
export declare function CommandPalette(props: CommandPaletteProps): React.ReactElement;
export declare namespace CommandPalette {
  /** A result group written as a child: read by its palette into `{ label, items }` and drawn exactly as that group; alone it draws a palette of its own with no footer. */
  const Group: ((props: CommandPaletteGroupProps) => React.ReactElement) & { nuiPalettePart: 'group' };
  /** A result written as a child, inside a Group or bare (bare results join the unlabeled group, as in data). Alone it draws a palette of its own with no footer. */
  const Item: ((props: CommandPaletteItemProps) => React.ReactElement) & { nuiPalettePart: 'item' };
  /** A filter written as a child: a FilterChip in the filter row, after `filters`, at most 8 in all. Alone it draws the chip. */
  const Filter: ((props: CommandPaletteFilterProps) => React.ReactElement | null) & { nuiPalettePart: 'filter' };
  /** The parts among children (read through the canvas's hosts) as the data they stand for. Never throws; at most 2,000 children are read. */
  function partsOf(children: React.ReactNode): { groups: Array<NuiCommandGroup | Exclude<NuiCommandItem, string>>; filters: FilterChipProps[] };
}

/** A palette result group written as a child of CommandPalette. */
export interface CommandPaletteGroupProps extends NuiBaseProps {
  /** Group heading, in `text-group-label`. */
  label?: React.ReactNode;
  /** Results in data, drawn before the Item children. */
  items?: NuiCommandItem[] | string;
  /** Inline styles (used when the group is drawn alone). */
  style?: React.CSSProperties;
  /** `CommandPalette.Item` children. */
  children?: React.ReactNode;
}

/** A palette result written as a child of CommandPalette or of a Group. */
export interface CommandPaletteItemProps extends NuiBaseProps {
  /** Result text. Without it, the item's text children are the label. */
  label?: React.ReactNode;
  /** A Solve expression shown highlighted instead of the label. */
  expr?: string;
  /** A kit icon name before the label. */
  icon?: string | false;
  /** Colors the icon. */
  tone?: NuiTone;
  /** Muted text at the right. */
  hint?: React.ReactNode;
  /** The shortcut, in Windows words (`"Ctrl J"`, `"Mod J"`). `kbd` is read when it is absent. */
  shortcut?: string | string[];
  /** The same as `shortcut`, with the data form's name. */
  kbd?: string | string[];
  /** A Solve result. */
  result?: React.ReactNode;
  /** The option the keyboard is on. */
  active?: boolean | 'true' | 'false';
  /** Inline styles (used when the item is drawn alone). */
  style?: React.CSSProperties;
  /** The label as text. */
  children?: React.ReactNode;
}

/** A filter written as a child of CommandPalette: FilterChip's props. */
export interface CommandPaletteFilterProps extends NuiBaseProps {
  /** The chip's name. Without it, the text children are. */
  label?: React.ReactNode;
  value?: React.ReactNode;
  icon?: string | false;
  avatar?: unknown;
  open?: boolean | 'true' | 'false';
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  onRemove?: () => void;
  removeLabel?: string;
  disabled?: boolean | 'true' | 'false';
  /** Inline styles (used when the chip is drawn alone). */
  style?: React.CSSProperties;
  /** The label as text. */
  children?: React.ReactNode;
}

export interface ToastProps extends Omit<NuiCommonProps, 'title'> {
  /** `assistant` for the board agent's work, `success` and `danger` for outcomes, `warning` for a refusal that is not a failure (a lock, a size limit, a folder that cannot be used), `neutral` for everything else. Default `'neutral'`. */
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'assistant' | NuiDeprecatedSignal;
  /** A kit icon name, drawn plain at `md` (18) in the tone's color (muted for neutral), centered on the title's line. Defaults to the tone's icon (assistant, circle-check, triangle-alert, circle-alert; none for neutral); `'none'` or `false` hides it and its gap. */
  icon?: string | false;
  /** What happened, in `text-body-medium` (children are used when it is absent). Clamped to two lines. */
  title?: React.ReactNode;
  /** One more sentence, in `text-small` muted. Clamped to three lines. */
  description?: React.ReactNode;
  /** A string becomes a small outline Button (such as "Undo"); a node is used as given. It sits beside the title, sized to its label, while its label is at most 12 letters (a wide character counts two); a longer one ("Show in File Explorer") goes under the text, sized to its label, so it is never cut. Ignored when `actions` draws a button. */
  action?: React.ReactNode;
  /** Up to two `sm` Buttons in a row under the text, `space-2` apart, each sized to its label: the first `default`, the second `outline` unless an action names its variant ("Restart now" and "Later"). Each carries its value as its native `value`. Parts (Buttons from a Slot or `slot="actions"`) are drawn as they are, in the same row. */
  actions?: NuiActions | React.ReactNode;
  /** Click handler for a string action, and for each button from `actions` after that action's own `onClick`; read the button's value from `event.currentTarget.value`. */
  onAction?: React.MouseEventHandler<HTMLButtonElement>;
  /** Shows a close button. A function is its click handler; `"true"` from static markup shows the button alone. */
  onDismiss?: (() => void) | boolean | 'true' | 'false';
  /** Accessible name of the close button. Default `'Dismiss'`. */
  dismissLabel?: string;
  children?: React.ReactNode;
  /** Click handler on the toast (opening what it reports). A click on the action or the close button does not run it. */
  onClick?: React.MouseEventHandler<HTMLDivElement>;
}
export declare function Toast(props: ToastProps): React.ReactElement;
export declare namespace Toast {
  /** How wide an action's label reads, in letters: a string, a number, or an element's `label` or text children (seen through the canvas wrapper), with a wide character (CJK, Hangul, full-width forms) counted twice and characters that draw nothing left out. At most 400. */
  function labelWidth(action: unknown): number;
  /** The most letters the single action holds beside the title (12); a longer one goes under the text. */
  const ACTION_FITS: number;
}

export interface BoardCardProps extends Omit<NuiCommonProps, 'title'>, NuiInlineEditProps<'title'> {
  /** The board's name (children are used when it is absent). Empty shows "Untitled board". */
  title?: React.ReactNode;
  /** A muted line, such as "6 notes · edited 2 hours ago" or "The board agent is working on this board": up to `metaLines` lines, an ellipsis after the last, the whole text as its `title`. */
  meta?: React.ReactNode;
  /** How many lines the meta may take before its ellipsis: `2` (the default) wraps it onto a second line, `1` keeps it to one. `"1"` from markup (trimmed) is `1`; anything else is `2`. Cards in a grid row keep one height either way (the row stretches each card). */
  metaLines?: 1 | 2 | '1' | '2';
  /** Colors the board's icon (`tone-<tone>-fg`; muted without it or with `'neutral'`); it also colors the main note in the preview. */
  tone?: NuiTone;
  /** A kit icon name, drawn plain at `md` (18) before the title, `leading-gap` (12) from it. Default `'board'`; `'none'` or `false` draws none, and the title starts at the edge. */
  icon?: string | false;
  /** What the miniature board shows: notes, a table, a mix (with an image and a connector), an empty canvas ("No notes yet" in `text-small` `muted-foreground` on the dots), or `tiles`, the board's blocks as colored tiles until its preview is made. Default `'notes'`. */
  preview?: 'notes' | 'table' | 'mixed' | 'empty' | 'tiles';
  /** The tiles for `preview="tiles"`: rectangles in percent of the preview `{ x, y, w, h, tone }`, a JSON string, or `"x y w h tone|…"` from markup. Each is clipped to the preview; one that is not four finite numbers, or has no area left, is skipped. At most 200. */
  blocks?: Array<{ x?: NuiNumberish; y?: NuiNumberish; w?: NuiNumberish; h?: NuiNumberish; tone?: NuiTone }> | string;
  /** Someone is working on the board: the icon becomes WorkingIcon (`md`), and the card says "An agent is working on this board" or "The board agent is working on this board" (visually hidden, and as the icon's tooltip). `true` reads as `'assistant'`. Default `'none'`. */
  working?: 'none' | 'agent' | 'assistant' | NuiBool;
  /** Deleted elsewhere: fades to 40% over `duration-base` (a static render draws it at 40%), hidden from assistive technology, with no link, menu or click. The host removes it after. */
  leaving?: NuiBool;
  /** `starter` is a starting-point card for an empty project: a button with a miniature (64 high) and the starter's icon and name; no star, meta or menu. Default `'board'`. */
  variant?: 'board' | 'starter';
  /** The starter, read own-property only: `blank` (`square`, neutral), `budget` (`wallet`, green), `plan` (`calendar-days`, blue), `mind-map` (`mind-map`, violet), `brainstorm` (`lightbulb`, amber). `title` replaces its name. Default `'blank'`. */
  starter?: 'blank' | 'budget' | 'plan' | 'mind-map' | 'brainstorm';
  /** Draws a filled `star` (`md`, 18) after the title. */
  starred?: boolean | 'true' | 'false';
  /** Selected: a `selection` edge (1px border and a 1px shadow, so it reads as 2) plus the `selection-halo`. */
  selected?: boolean | 'true' | 'false';
  /** Renames the board in place: `true` or `'title'` draws the name as an InlineText field in the title's box (`text-heading`, so the card does not move), its text selected, named "Board name". While it is edited the card is not a link and a click in the field does not run `onClick`. The card's one part is `'title'`, its default. When editing ends with focus lost, focus goes back to the card's link, else its More button. */
  editing?: 'title' | boolean | 'true' | 'false';
  /** Called with `'title'` and the new name (trimmed, at most 500 characters, direction overrides removed) on Enter or when the field is left. */
  onCommit?: (part: 'title', value: string) => void;
  /** Called with `'title'` on Escape, or when the name is left empty. */
  onCancel?: (part: 'title') => void;
  /** Called with `'title'` on F2 on the card (Enter keeps opening the board) or a double click on the name. The host decides and sets `editing`. */
  onEditRequest?: (part: 'title') => void;
  /** Called first for every key on the card; calling `preventDefault` keeps F2 from asking to rename. */
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>;
  /** Renders the card as a link to this address. Script URLs are dropped. With a `menu`, the link is the title's, stretched over the card, since a link cannot hold the More button. */
  href?: string;
  /** Draws a More button (ghost `icon-sm` 32, `ellipsis`, `aria-haspopup="menu"`) at the end of the title row. A function is its click handler, and a click on it does not run `onClick`; `true` or `"true"` from static markup draws the button alone. A string is never run. */
  menu?: (() => void) | boolean | 'true' | 'false';
  /** The board's menu is open: the More button is expanded and stays on show. */
  menuOpen?: boolean | 'true' | 'false';
  /** Accessible name of the More button. Default "More actions for {title}" (at most 120 characters of the title). */
  menuLabel?: string;
  /** `'hover'` hides the More button until the card is hovered, focused or selected; `'always'` shows it at rest. The star always shows. Default `'hover'`. */
  reveal?: NuiReveal;
  /** Click handler. */
  onClick?: React.MouseEventHandler<HTMLElement>;
  children?: React.ReactNode;
}
export declare function BoardCard(props: BoardCardProps): React.ReactElement;

export interface ListRowProps extends Omit<NuiCommonProps, 'title'> {
  /** The main text, `text-body-medium`, one line with an ellipsis (two with `wrap`). Children are used when absent; empty shows "Untitled". Bidi embeddings and overrides are dropped from a string. */
  title?: React.ReactNode;
  /** The second line, `text-small`, `muted-foreground`. */
  description?: React.ReactNode;
  /** A path drawn with PathText (`middle`, `caption`) on the second line, after the description. */
  path?: string;
  /** Short muted text (`text-small`): at the end, or the middle column of `columns` ("Planning", "84 MB", "Deleted 2 days ago"). */
  meta?: React.ReactNode;
  /** A Solve result, `text-mono-medium` in `result`, tabular, at the end. It never shrinks: the meta and the action labels give way first, and it is cut only when wider than the end part (at most 40% of a row whose end holds only text). Never computed by the kit. */
  result?: React.ReactNode;
  /** Read before the result, visually hidden. Default `'Total'`; empty reads none. */
  resultLabel?: string;
  /** A shortcut at the end, as `sm` key caps. */
  kbd?: string | string[];
  /** Default `'windows'`. */
  platform?: Platform;
  /** A status line under the second line: a string, or `{ text, tone, icon }`; `icon: true` (the default) draws the tone's own icon at `xs` (`info`, `circle-check`, `triangle-alert`, `circle-alert`). A row with a status keeps its actions on show. */
  status?: React.ReactNode | { text?: React.ReactNode; tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; icon?: string | boolean };
  /** Leading: a kit or `ms:` icon name, drawn plain at `md`, centered on the title's line. `none` or `false` draws none, and no gap. */
  icon?: string | false;
  /** The icon's color (`tone-<tone>-fg`). Default: `muted-foreground`. */
  tone?: NuiTone;
  /** Leading: an Avatar, 32 in a default row and 24 in a `sm` row. */
  avatar?: NuiPerson;
  /** Leading: any node, such as a Logo mark. Wins over `thumbnail`, `avatar` and `icon`. */
  media?: React.ReactNode;
  /** Leading: an image's URL, a square picture, `control-lg` (40) in a default row and 24 in a `sm` row (ImageCard's `src` rule: `data:image/` pictures, `http(s)`, `blob:` and relative URLs). A refused or failed URL draws `icon`, `image` when none. Wins over `avatar` and `icon`. */
  thumbnail?: string;
  /** Default `''` (decorative: the title names the file). */
  thumbnailAlt?: string;
  /** Small Buttons at the end (or below). Strings are `outline`. At most 3. Each is described by the title ("Clear, Board previews"). Parts (Buttons from a Slot or `slot="actions"`) are drawn as they are, each the person's own control, and wait for hover or focus like the others when every one is a control a keyboard reaches. */
  actions?: NuiActions | React.ReactNode;
  /** Called with an action's value, after that action's own `onClick`. */
  onAction?: (value: string) => void;
  /** `end` or `below` the text (a narrow column such as the launcher's). Default `'end'`. */
  actionsPlacement?: 'end' | 'below';
  /** Draws the row's More button (ghost `icon-sm`, `ellipsis`, `aria-haspopup="menu"`). A function is its handler; `"true"` from markup draws it alone; a string is never run. */
  menu?: (() => void) | NuiBool;
  /** Default "More actions for {title}" (at most 120 characters of the title). */
  menuLabel?: string;
  menuOpen?: NuiBool;
  /** `hover` hides the More button and the actions until the row is hovered, focused within, selected or its menu is open (they keep their place and Tab stop), except on a row with a `status` or a disabled row. `always` shows them. Default `'hover'`. */
  reveal?: NuiReveal;
  /** The title becomes a link stretched over the row. Script and data URLs are dropped. */
  href?: string;
  /** The title becomes a button stretched over the row. */
  onClick?: React.MouseEventHandler<HTMLElement>;
  /** The current row: `selection-soft` with a `selection` marker at its start (stroke-emphasis, 2) and `aria-current="true"`. */
  selected?: NuiBool;
  /** Dims the text by color (a vault whose folder is missing). */
  dimmed?: NuiBool;
  /** 50% and inert; `aria-disabled`, no link, no click. */
  disabled?: NuiBool;
  /** Renames the row in place: `true`, `'true'` or `'title'` draws the title as an InlineText field named "Name" in the title's own box (so the row does not move), its text selected. When it turns off again with focus lost, focus goes back to the row's link or button, else its More button. */
  editing?: 'title' | NuiBool;
  /** Called once with the new name (trimmed, at most 500 characters, direction overrides removed) on Enter or when the field is left; an empty name calls `onRenameCancel`. A name the host turns down (it keeps `editing` on) is drawn again in a new field, ready to be changed and committed again. Not called when `onCommit` is given. */
  onRename?: (title: string) => void;
  /** Called on Escape, or when the name is left empty. Not called when `onCancel` is given. */
  onRenameCancel?: () => void;
  /** The inline editing contract (SPEC.md section 6): called with `'title'` and the new name. Wins over `onRename`. */
  onCommit?: (part: 'title', value: string) => void;
  /** Called with `'title'` on Escape, or when the name is left empty. Wins over `onRenameCancel`. */
  onCancel?: (part: 'title') => void;
  /** Called with `'title'` on F2 on the row's link or button (Enter keeps opening it), or, on a row that only shows its name, a double click, F2 or Enter on the name, which is then a Tab stop. The host decides and sets `editing`. */
  onEditRequest?: (part: 'title') => void;
  /** `default`: up to two lines, at least 64 high; `sm`: one line, at least `control-lg` (40). Default `'default'`. */
  size?: 'default' | 'sm';
  /** `stack`, or `columns` (2 : 1 : 1, so rows line up as a table). Default `'stack'`. */
  layout?: 'stack' | 'columns';
  /** What it sits on: `panel` (a page, a dialog, a side panel) hovers in `accent`; `ground` in `accent-on-ground`. Default `'panel'`. */
  surface?: 'panel' | 'ground';
  /** Lets the title and the second line take two lines each. */
  wrap?: NuiBool;
  children?: React.ReactNode;
}
export declare function ListRow(props: ListRowProps): React.ReactElement;

export interface ListProps extends NuiCommonProps {
  /** The rows, each put in its own `li`. Arrays are flattened (4 levels); empty values are skipped. At most 200; a last line counts the rest ("250 more"). */
  children?: React.ReactNode;
  /** Hairlines in `border` between rows, inset by `row-padding-x`. Default `true`. */
  dividers?: NuiBool;
  /** Pulls the rows out by `row-padding-x`, so their text lines up with the column's edge. Default `false`. */
  flush?: NuiBool;
  /** Space between rows: `'0'`, `'1'` (`space-1`) or `'2'` (`space-2`). Anything else is `'0'`. Default `'0'`. */
  gap?: '0' | '1' | '2' | 0 | 1 | 2;
  /** Accessible name. */
  label?: string;
  /** A polite live list: `aria-live="polite"`, `aria-relevant="additions"`. */
  live?: NuiBool;
  /** Drawn when there are no rows. A string is a `text-small` line in `muted-foreground`, padded `space-3` `row-padding-x`. */
  empty?: React.ReactNode;
}
export declare function List(props: ListProps): React.ReactElement;

/** One card of an OptionCardGroup: OptionCard's props plus its value and the content it opens. */
export type NuiOptionCardGroupItem =
  | string
  | (Pick<OptionCardProps, 'title' | 'description' | 'icon' | 'tone' | 'thumbnail' | 'badge' | 'trailing' | 'disabled'> & {
      /** What `onValueChange` reports. Default: the title's text. Two cards with one value are told apart. */
      value?: string;
      /** Drawn once under the grid, the group's full width, while this card is chosen. */
      detail?: React.ReactNode;
      /** The starting choice of a group given no `value` and no `defaultValue` (the first card marked wins). Never drawn on the card itself, whose chosen state is the group's. */
      selected?: boolean | 'true' | 'false';
    });

export interface OptionCardGroupProps extends NuiCommonProps {
  /** The cards: a list, or a JSON string from markup. At most 8; own properties only. */
  items?: NuiOptionCardGroupItem[] | string;
  /** The chosen value. Controlled only together with `onValueChange`; alone it is the starting choice. */
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Cards per row, 1 to 4; one column below `bp-narrow`. Default `1`. */
  columns?: NuiNumberish;
  /** Accessible name of the radiogroup. */
  label?: string;
  /** `OptionCard` children, read as cards after `items` (at most 8 in all), each drawn exactly as the same card in data, inside the canvas host that held it so the canvas can select it. A card's `value`, `detail` (a prop, or a `detail` slot) and `selected` are read as in data; its text children are its title when it has none. Other children are not drawn. */
  children?: React.ReactNode;
}
export declare function OptionCardGroup(props: OptionCardGroupProps): React.ReactElement;
export declare namespace OptionCardGroup {
  /** The OptionCard children (read through the canvas's hosts) as the cards they stand for. Never throws. */
  function cardsOf(children: React.ReactNode): Exclude<NuiOptionCardGroupItem, string>[];
}

export interface CardGridProps extends NuiCommonProps {
  /** The cards, each put in its own `li`. At most 500; a last line counts the rest. */
  children?: React.ReactNode;
  /** Columns at or above `bp-inspector-dock` (1232), 1 to 6. Below it the grid takes half, rounded up; below `bp-narrow` (760) at most 2. Default `4`. */
  columns?: NuiNumberish;
  /** Accessible name ("Boards", "Starting points"). */
  label?: string;
  /** Drawn in place of the grid when empty. A string is a `text-small` line in `muted-foreground`. */
  empty?: React.ReactNode;
}
export declare function CardGrid(props: CardGridProps): React.ReactElement;


// ---- 35-overlays ----
// ---- 35-overlays: Overlay, Dialog, Sheet, Popover, Banner (KIT-ADDITIONS.md section 6.4) ----
// They compose only 00-core and 10-actions. `NuiBool` is declared in 20-forms, `NuiNumberish` in
// 60-canvas, and `NuiCommonProps`, `NuiActions` and `NuiPerson` in 10-actions; the combined
// index.d.ts lets any group name them. Every overlay renders open and in place; `open={false}`
// draws nothing. Every node prop can also be filled by a child: a `Nui.Slot` with `name` set to
// the prop, or a child carrying `slot="<prop>"` (SPEC.md section 4, Slots); the prop wins.
// `NuiAnchor` and `NuiPlacement` are declared in 00-core.

export interface OverlayProps extends NuiCommonProps {
  /** Whether it is drawn. `false` (or "false") draws nothing. Default `true`. */
  open?: NuiBool;
  /** `workspace` starts under the title bar row (`topbar-height`), so the caption buttons stay live; `window` covers the whole window, only where the system draws the caption buttons or there is no title bar row. Default `'workspace'`. */
  scope?: 'workspace' | 'window';
  /** `center` (dialogs); `top`, 96 from its top edge (the palette); `end` (a sheet). Default `'center'`. */
  align?: 'center' | 'top' | 'end';
  /** `dim` draws `scrim` with `blur-scrim`; `clear` catches presses without dimming. Default `'dim'`. */
  scrim?: 'dim' | 'clear';
  /** `absolute` fills the nearest positioned ancestor (`nui-app` in a mockup, which the screen gives `position: relative`); `fixed` fills the viewport. Default `'absolute'`. */
  position?: 'absolute' | 'fixed';
  /** Called when the scrim itself is pressed: the press must start and end on the scrim, so a text selection dragged out of a dialog, or a press dragged from the scrim into it, is not a dismissal. A press on the scrim never moves focus. */
  onDismiss?: (reason: 'scrim') => void;
  children?: React.ReactNode;
}
/** The layer under a dialog, a sheet or the search palette: a scrim and an alignment. It has no role; the content carries the dialog semantics, and the app makes what is underneath `inert` while it is open, except the caption buttons and the drag space. */
export declare function Overlay(props: OverlayProps): React.ReactElement | null;

export interface DialogProps extends Omit<NuiCommonProps, 'title'> {
  /** Whether it is drawn. Default `true`. */
  open?: NuiBool;
  /** The title, `text-title` (20/28) in an `h2`. A string drops bidi embedding, override and isolate characters, so a reported name cannot read backwards. Slot: `title`. */
  title?: React.ReactNode;
  /** One or two sentences under the title, `text-small`, `muted-foreground`, cleaned as the title is. Text is a `p`; parts are a `div`. Slot: `description`. */
  description?: React.ReactNode;
  /** A kit or `ms:` icon name, drawn plain at `md` before the title, in the tone's color. `'none'` or absent draws none. */
  icon?: string;
  /** `info`, `warning`, `danger`, `assistant`, or `neutral` (`muted-foreground`). `signal` is read as `assistant`. `warning` and `danger` also make it an alert dialog. Default `'neutral'`. */
  tone?: 'neutral' | 'info' | 'warning' | 'danger' | 'assistant' | 'signal';
  /** `sm` `dialog-width-sm` (480), `md` `dialog-width-md` (560), never wider than the window allows. Any other value (`'lg'`) is `md`. Default `'md'`. */
  size?: 'sm' | 'md';
  /** The footer's Buttons, at the end, primary first (Windows' order). Strings: the first `default` (ink), the rest `outline`. At most 4. Parts (Buttons in a Slot named `actions`, or with `slot="actions"`) are drawn as they are. The footer wraps rather than cut a button. Slot: `actions`. */
  actions?: NuiActions | React.ReactNode;
  /** Called with an action's value (its label unless it sets `value`) when it is pressed. */
  onAction?: (value: string) => void;
  /** Content at the footer's start (a Checkbox "Open in new window"). Slot: `footerStart` (or `footer-start`). */
  footerStart?: React.ReactNode;
  /** Parts at the footer's end, after the actions, wrapping with them: Buttons placed on a canvas. Slot: `footer`. */
  footer?: React.ReactNode;
  /** The first string action becomes `destructive`, the dialog an alert dialog, and focus goes to the first action that is not destructive (with none, the close button, then the panel; never a destructive action). */
  destructive?: NuiBool;
  /** The close button, Escape and the scrim call `onClose`. `false` leaves only the actions. Default `true`. */
  dismissible?: NuiBool;
  onClose?: (reason: 'close' | 'escape' | 'scrim') => void;
  /** The close button's accessible name. Default `'Close'`. */
  closeLabel?: string;
  /** Draws its own Overlay. `false` draws the panel alone, for galleries. Default `true`. */
  scrim?: NuiBool;
  /** Passed to its Overlay. Default `'workspace'`. */
  scope?: 'workspace' | 'window';
  /** Wraps the body and footer in a `form`; the first action becomes `type="submit"`. */
  onSubmit?: React.FormEventHandler<HTMLFormElement>;
  /** Moves focus into the dialog when it opens, unless a child already took it (an Input with `autoFocus`). Default `true`. */
  autoFocus?: NuiBool;
  /** The body: a column `field-gap` apart that scrolls on its own. `Dialog.Action` children are read as actions instead (after `actions`, at most 4 in all), each drawn exactly as the same action in data, inside the canvas host that held it so the canvas can select it. */
  children?: React.ReactNode;
}
/** shadcn `Dialog` and `AlertDialog`: a confirmation, an error with its next steps, a form. `role="dialog"` (or `alertdialog`), `aria-modal`, Tab kept inside, Escape and the scrim call `onClose` when dismissible. */
export declare function Dialog(props: DialogProps): React.ReactElement | null;
export declare namespace Dialog {
  /** An action written as a child: read by its Dialog into the action `actions` takes and drawn exactly as that action (the first ink, the rest outline, unless it names a variant). Alone it draws its Button, `default` unless it names a variant. */
  const Action: ((props: DialogActionProps) => React.ReactElement | null) & { nuiDialogPart: 'action' };
  /** The Dialog.Action children (read through the canvas's hosts) as the actions they stand for, as `Nui.Button.actions` reads them. Never throws. */
  function actionsOf(children: React.ReactNode): Array<{ label: string; variant: string | null; icon: string; value: string; disabled: boolean; loading: boolean; onClick: React.MouseEventHandler<HTMLButtonElement> | null }>;
}

/** A dialog action written as a child of Dialog: one entry of `NuiActions`. */
export interface DialogActionProps extends NuiBaseProps {
  /** The verb, in sentence case ("Delete board"). Without it, the text children are. */
  label?: string;
  /** Button variant. When absent, the dialog's rule for its position decides. */
  variant?: 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link';
  /** A kit icon name before the label. */
  icon?: string;
  /** What `onAction` reports. Default: the label's text. */
  value?: string;
  disabled?: NuiBool;
  loading?: NuiBool;
  /** Called when the button is pressed, before the dialog's own `onAction`. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** Inline styles (used when the action is drawn alone). */
  style?: React.CSSProperties;
  /** The label as text. */
  children?: React.ReactNode;
}

/** One section of release notes in a Sheet. */
export interface NuiSheetSection {
  /** An `h3` in `text-heading` ("Mind maps"). */
  title?: string;
  /** A `text-small` line under it. */
  description?: string;
  /** A bulleted list in `text-body`: an array, or a pipe string. At most 50. */
  items?: string[] | string;
}

export interface SheetProps extends Omit<NuiCommonProps, 'title'> {
  /** Whether it is drawn. Default `true`. */
  open?: NuiBool;
  /** `text-title` in an `h2` ("What's new in 0.12.0"). Slot: `title`. */
  title?: React.ReactNode;
  /** `text-small`, `muted-foreground`. Slot: `description`. */
  description?: React.ReactNode;
  /** Release notes: each an `h3` in `text-heading`, an optional `text-small` line, and a bulleted list in `text-body`. A list or a JSON string; a string entry is a section's title; items may be a pipe string. At most 20 sections of 50 items. */
  sections?: NuiSheetSection[] | string;
  /** More content after the sections. `Sheet.Section` children are read as sections instead (after `sections`, at most 20 in all), each drawn exactly as the same section in data, inside the canvas host that held it so the canvas can select it. */
  children?: React.ReactNode;
  /** Strings: the first `default`, the rest `outline`. At most 3. Parts (Buttons in a Slot named `actions`, or with `slot="actions"`) are drawn as they are. Slot: `actions`. */
  actions?: NuiActions | React.ReactNode;
  onAction?: (value: string) => void;
  /** Parts at the footer's end, after the actions. Slot: `footer`. */
  footer?: React.ReactNode;
  /** Default `true`. */
  dismissible?: NuiBool;
  onClose?: (reason: 'close' | 'escape' | 'scrim') => void;
  /** Default `'Close'`. */
  closeLabel?: string;
  /** Draws its own Overlay (workspace, end-aligned, dimmed). Default `true`. */
  scrim?: NuiBool;
  /** Width in px, 400 to 640 (clamped; not a finite number is the default). Default `inspector-width-max` (560). */
  width?: NuiNumberish;
}
/** shadcn `Sheet`: the What's new panel over Home, against the end edge, the workspace's height less `space-2`. */
export declare function Sheet(props: SheetProps): React.ReactElement | null;
export declare namespace Sheet {
  /** How a sheet reads its `sections`: `Sheet.sections('[{"title":"Mind maps","items":"A|B"}]')`. */
  function sections(v: unknown): Array<{ title: string; description: string; items: string[] }>;
  /** A section written as a child: read by its Sheet into `{ title, description, items }` and drawn exactly as that section. Its text children are its description when it has none. Alone it draws the section. */
  const Section: ((props: SheetSectionProps) => React.ReactElement | null) & { nuiSheetPart: 'section' };
  /** The Sheet.Section children (read through the canvas's hosts) as the sections they stand for. Never throws. */
  function sectionsOf(children: React.ReactNode): Array<{ title: string; description: string; items: string[] }>;
}

/** A section of release notes written as a child of Sheet. */
export interface SheetSectionProps extends NuiBaseProps {
  /** An `h3` in `text-heading`. */
  title?: string;
  /** A `text-small` line under it. Without it, the text children are. */
  description?: string;
  /** A bulleted list: an array, or a pipe string (`"Faster boards|Mind maps"`). At most 50. */
  items?: string[] | string;
  /** Inline styles (used when the section is drawn alone). */
  style?: React.CSSProperties;
  /** The description as text. */
  children?: React.ReactNode;
}

export interface PopoverProps extends NuiCommonProps {
  /** Whether it is drawn. Default `true`. */
  open?: NuiBool;
  /** Accessible name ("Rename board"). */
  label?: string;
  /** For a CSS anchor name, or a popover drawn in place. Default `'bottom'`, or the side `placement` names. */
  side?: 'bottom' | 'top' | 'start' | 'end';
  /** For a CSS anchor name, or a popover drawn in place. Default `'start'`, or the alignment `placement` names. */
  align?: 'start' | 'center' | 'end';
  /**
   * What it is placed against.
   * - An element, an element's id, or a rect `{ x, y, width, height }` in viewport pixels (or its JSON from markup): placed `position: fixed` beside it by `placement`, `space-2` away, flipped to the other side when it does not fit and kept inside the viewport less `space-2`, with its height (beside the anchor, its width) capped where neither side holds it. Fixed, it escapes a Dialog's or a Sheet's clipping. An id is found after layout and kept found (drop 4): when the element mounts after the popover (a part a host draws into a slot), moves, is replaced or resized, and when the window resizes or anything scrolls. Until it is placed (an id no element has yet, an element with no box, every element and id on a server) the popover draws nothing: `data-anchor-state="pending"`, hidden, out of the page's flow, taking no press, never at 0, 0. A rect measured from the viewport is placed by CSS before the page is measured.
   * - A CSS anchor name (`--nui-switcher`, matching `^--[a-z][a-z0-9-]{0,39}$`) declared with `anchor-name` on the opener: placed `position: absolute` by the browser, by `side` and `align`. It is clipped like any child, so inside a Dialog use an element, an id or a rect.
   * - Anything else: drawn in place.
   */
  anchor?: NuiAnchor;
  /** What a rect anchor is measured from (drop 4): `'parent'`, the overlay's nearest ancestor that draws a box (a canvas host is passed over: the canvas's `sc-host-x` wrapper, drawn `display: contents` or as a box, and `sc-if`, `sc-for`, `dc-import` and `x-import`), or an element's id, so a static mockup can place a menu inside its artboard rather than the window. The rect's `x` and `y` are then from the frame's inside top-left corner; the overlay follows the frame when it moves, and draws nothing until the frame is laid out. Absent, `'viewport'` or anything else: the viewport, as before. Ignored for an element or an id anchor. */
  anchorFrame?: NuiAnchorFrame;
  /** Where it goes against an element, id or rect anchor. Mirrors in a right-to-left page. Default `'bottom-start'`. */
  placement?: NuiPlacement;
  /** Width in px, 160 to 560. Default: its content's width. */
  width?: NuiNumberish;
  /** `popover` fill, or `glass` (`glass-strong` with `blur-glass` and `glass-border`), for a surface that hangs over the canvas. Default `'popover'`. */
  surface?: 'popover' | 'glass';
  /** The inside padding: `md` is `space-3` (12), for a form or a picker; `sm` is `space-2` (8), for a popover that holds a list whose rows carry their own `row-padding-x`. Default `'md'`. */
  padding?: 'sm' | 'md';
  /** Escape, or a press outside. A press on the opener (the anchor element, the element with the anchor's id, or the element whose `anchor-name` holds `anchor`) is the opener's own and is not reported, so an opener that toggles the popover closes it. With `'outside'` the press itself comes second, so the host can decide what else is not outside. Escape that ends an IME composition is left to the field. */
  onClose?: (reason: 'escape' | 'outside', event?: PointerEvent) => void;
  children?: React.ReactNode;
}
/** shadcn `Popover`: a non-modal `dialog` under its opener (the switcher's list, the rename field, the icon picker). */
export declare function Popover(props: PopoverProps): React.ReactElement | null;
export declare namespace Popover {
  /** The CSS anchor name a popover accepts, or '': `Popover.anchor('--nui-switcher')`. */
  function anchor(v: unknown): string;
  /** How an anchor is placed: `'css'` (a CSS anchor name), `'fixed'` (an element, an id or a rect) or `''` (drawn in place). */
  function mode(v: unknown): 'css' | 'fixed' | '';
  /** The style a rect-anchored popover draws with before the page is measured: `position: fixed`, `space-2` from the rect, by its far edge above or before it. `null` for anything that is not a rect. */
  function serverPlace(rect: unknown, placement?: NuiPlacement | string): React.CSSProperties | null;
}

/** A Banner action: any `NuiAction`, and as an object also `pressed`, which makes it a toggle Button (`aria-pressed`). */
export type NuiBannerAction = NuiAction | (Exclude<NuiAction, string> & {
  /** `true` draws it pressed (the secondary fill), `false` released (outline). Absent: an ordinary action. */
  pressed?: NuiBool;
});

export interface BannerProps extends Omit<NuiCommonProps, 'title'> {
  /** Color and meaning: `info`, `assistant`, `warning`, `danger`, or `neutral`. `signal` is read as `assistant`. Default `'neutral'`. */
  tone?: 'neutral' | 'info' | 'assistant' | 'warning' | 'danger' | 'signal';
  /** A kit or `ms:` icon name, `true` for the tone's own, or `false`. A name Icon cannot draw is read as `true`. Default `true`. */
  icon?: string | boolean;
  /** An Avatar 24 in place of the icon: the agent a branch belongs to. */
  avatar?: NuiPerson;
  /** The main line, `text-body-medium` (`text-label` in a pill). Children are used when absent. Slot: `title`. */
  title?: React.ReactNode;
  /** `text-small` `muted-foreground`, after the title when it fits, under it when not. Not drawn in a pill. A node may hold Badges. Slot: `description`. */
  description?: React.ReactNode;
  /** Small Buttons at the end. Strings: the first that is not a toggle `default`, the rest `outline`. An action with `pressed` is a toggle (Branch review's Review). At most 3. Parts (Buttons in a Slot named `actions`, or with `slot="actions"`) are drawn as they are; a Button part with `aria-pressed="true"` is drawn as a pressed toggle. Slot: `actions`. */
  actions?: NuiBannerAction[] | string | React.ReactNode;
  /** Called with an action's value after its own `onClick`. A toggle also passes the state it asks for (`!pressed`); the host keeps `pressed` and draws it again. */
  onAction?: (value: string, pressed?: boolean) => void;
  /** Shows a close button. A function is its handler; "true" from markup shows it alone. A close button with no title, description or action is not drawn: the banner is empty. */
  onDismiss?: (() => void) | NuiBool;
  /** Default `'Dismiss'`. */
  dismissLabel?: string;
  /** `canvas`: a glass bar over the board (BoardView's `banners`). `workspace`: a tinted strip between the title bar row and the workspace. Default `'canvas'`. */
  placement?: 'canvas' | 'workspace';
  /** `bar` or `pill` (always `canvas`). Default `'bar'`. */
  shape?: 'bar' | 'pill';
  children?: React.ReactNode;
}
/** shadcn `Alert` as a bar: an agent's branch, viewing the past, the full disk, agents paused. `role="alert"` for `danger`, `role="status"` otherwise. */
export declare function Banner(props: BannerProps): React.ReactElement;


// ---- 40-shell ----
// ---- 40-shell: Logo, AppMark, CaptionButtons (WindowControls), TitleBar, Breadcrumb, SearchTrigger, SidebarGroup, SidebarItem, Sidebar, Page, BoardSwitcherList, BoardBar, PanelHeader, EntityHeader, Section, PropertyRow, ChatMessage, ChangeCard ----
// NuiTone and NuiCommonProps are declared in 10-actions, Platform in 00-core. Sizes follow DENSITY.md
// section 7 as REVIEW-PASS.md section 2.5 moves them, and the window chrome TITLEBAR.md; icon props take
// kit icon names (Nui.Icon.names()) or `ms:` Material Symbols names, drawn plain at `md` (18) with no
// chip; `icon: 'none'` (or `false`) draws no icon and its gap goes with it. Shortcuts read in Windows
// words ("Ctrl K") unless `platform` is `'macos'`.
// Slots (SPEC.md section 4): every node prop below can also be filled by children, by a
// `Nui.Slot name="<prop>"` child or by any child carrying `slot="<prop>"`, so canvas markup can
// write it. TitleBar: switcherList, boardMenu. SidebarGroup: label, action, emptyText. SidebarItem: label,
// trailing. Sidebar: header, footer. Page: title, meta, description, actions, toasts. BoardBar:
// switcherList, menu, actions. PanelHeader:
// title, description, actions. EntityHeader: title, subtitle, badge, action. Section: title,
// description, action. PropertyRow: label, value, hint. ChatMessage: author, time. ChangeCard:
// title, actions. The prop wins over its slot. Children placed on a canvas each sit in a display:
// contents wrapper; every component here draws the same with them wrapped.

// NuiReveal is declared in 30-surfaces; the combined index.d.ts lets every group name it.

/** The five forms of the Notorious logo, each one of the final asset pack's files drawn at a size. */
export type NuiLogoVariant = 'mark' | 'horizontal' | 'stacked' | 'wordmark' | 'app-icon';

export interface LogoProps extends NuiCommonProps {
  /** Which form to draw. `mark`: the Clover on its own. `horizontal`: the mark followed by the word "notorious" (the primary lockup). `stacked`: the mark centered over the word. `wordmark`: the word alone. `app-icon`: the mark on a macOS or Windows icon tile. Unknown values fall back to `'mark'`. Default `'mark'`. */
  variant?: NuiLogoVariant;
  /** Size in px; a numeric string such as `"32"` (static canvas markup) is read as a number. `mark` and `app-icon`: the square (default 32 and 64). `horizontal`: the mark's height (default 24; the lockup is 6.72 times as wide). `stacked` and `wordmark`: the width (default 160 and 120). Clamps to the minimums (mark 16, horizontal 20, stacked 72, wordmark 72, app icon 16) and to 4096; a negative, non-finite or non-numeric value is the default. Never throws. */
  size?: number | string;
  /** Color of the mark, from the fixed `logo-*` tokens. `auto` is ink on the light theme and white on the dark; `accent` is the brand's #FF5A36, for the mark and fills, never for text. Ignored by `app-icon`, whose tile decides its mark. Default `'auto'`. */
  tone?: 'auto' | 'accent' | 'ink' | 'white';
  /** Color of the word in `horizontal`, `stacked` and `wordmark`. The word is never accent (accent text on paper is 2.97:1), so any other value is `auto`. It applies beside an accent mark (where `auto` is ink on light and white on dark) and to the wordmark on its own; beside an ink, white or auto mark the word always takes the mark's color and `wordTone` is ignored, so a lockup is always one of the pack's four colorways. Default `'auto'`. */
  wordTone?: 'auto' | 'ink' | 'white';
  /** App icon shape: the macOS squircle (824 on the 1024 grid) or the Windows rounded square (0.94 of the canvas). Default `'macos'`. */
  platform?: 'macos' | 'windows';
  /** App icon tile color, with the brand's pairing for the mark: `accent` tile with a white mark (the pack's icon), `ink` tile with an accent mark, `white` tile with an accent mark. The white tile has no edge, so it needs a ground darker than white (`muted`, ink or night), never `card` or paper. Default `'accent'`. */
  tile?: 'accent' | 'ink' | 'white';
  /** Which geometry to draw. `auto` picks the small cut (the center ring pulled in so it does not close onto the lobes) when the drawn mark is under 24px, and for an app icon at 32px and below, where the mark also grows on the tile. Ignored by `wordmark`. Default `'auto'`. */
  cut?: 'auto' | 'standard' | 'small';
  /** Accessible name: the root is `role="img"` with this as its `aria-label`. An empty string makes the logo decorative (`aria-hidden="true"`, no role), for a logo beside visible text that already says "Notorious". Invisible text falls back to the default. Default `'Notorious'`. */
  label?: string;
}
/** The Notorious logo (the Clover): mark, lockups, word and app icons. The geometry lives in one `BRAND_MARK` object in the source and the color in the `logo-*` tokens, so neither is ever redrawn by a screen. */
export declare function Logo(props: LogoProps): React.ReactElement;

export interface AppMarkProps extends NuiCommonProps {
  /** Mark height in px. The mark clamps to 16 at the smallest, the wordmark lockup to 20 (134px wide); both cap at 512. Default `20`. */
  size?: number | string;
  /** Accessible name of the logo (`role="img"`). Empty or invisible text falls back to the default, so `label` cannot hide an AppMark; `aria-hidden` can, and makes it decorative (no role, no name). Default `'Notorious'`. */
  label?: string;
  /** Color of the mark, mapped onto Logo's tones: `ink` is `auto` (ink on light, white on dark), `signal` is `accent`, `paper` is `white` (for a mark on an ink or accent fill), and `current` draws the mark and word in `currentColor`, so a parent can dim it with the text around it (the title bar's main menu in an inactive window). Default `'ink'`. */
  tone?: 'ink' | 'signal' | 'paper' | 'current';
  /** Draws the horizontal lockup: the mark followed by the word "notorious". The word is always ink or white (or `currentColor` with the `current` tone), never accent. Accepts `"true"` / `"false"`. */
  wordmark?: boolean | 'true' | 'false';
  /** Which geometry to draw. `auto` uses the small cut below 24px (the center ring pulled in so it does not close onto the lobes) and the standard cut from 24. Default `'auto'`. */
  cut?: 'auto' | 'standard' | 'small';
}
/** The top bar's logo: a thin wrapper of `Logo` that keeps AppMark's tone names and its 20px default. */
export declare function AppMark(props: AppMarkProps): React.ReactElement;

/** A part of the caption buttons a host or mockup marks as hovered or pressed. */
export type NuiCaptionPart = 'none' | 'minimize' | 'maximize' | 'close'
  /** @deprecated The British names of `minimize` and `maximize` (ADR-0013), read as them. */
  | 'minimise' | 'maximise';
/** What a caption button reports: `restore` is the maximize button of a maximized window. */
export type NuiCaptionAction = 'minimize' | 'maximize' | 'restore' | 'close';

export interface CaptionButtonsProps extends NuiCommonProps {
  /** `windows`: the three caption buttons, minimize, maximize (Restore down when `maximized`) and close, each `caption-button-width` (46) wide and full height, flush to the corner with no gap and no radius. `macos`: three 12px circles in `border-strong`, `space-2` apart, a decorative drawing for mockups (the system draws the real ones). Any other value is `'windows'`. Default `'windows'`. */
  platform?: Platform;
  /** The window fills the screen: the middle button draws Windows' restore glyph, is named "Restore down" and reports `restore`. Accepts `"true"` / `"false"`. */
  maximized?: boolean | 'true' | 'false';
  /** @deprecated The British name of `maximized` (ADR-0013), read only when `maximized` is not given. */
  maximised?: boolean | 'true' | 'false';
  /** The window is not in front: glyphs in `titlebar-inactive-foreground`, back to full color on hover. Accepts `"true"` / `"false"`. */
  inactive?: boolean | 'true' | 'false';
  /** Height in px, from 24 to 400, for a window whose caption is not the title bar's 52. A smaller, negative or non-finite value is the default, the height of the parent (`topbar-height` in the title bar). */
  height?: number | string;
  /** `drawn`: 1px SVG copies of Windows 11's glyphs at `caption-glyph` (10), which look the same on every system and on the server. `system`: the code points E921, E922, E923 and E8BB set in Segoe Fluent Icons (Segoe MDL2 Assets on Windows 10), for the app on Windows, where those fonts exist; elsewhere they draw nothing. Default `'drawn'`. */
  glyphs?: 'drawn' | 'system';
  /** Draws that button hovered, with its tooltip shown at once: for mockups, and for a host that owns hit testing over the buttons. Unknown values are `'none'`. Default `'none'`. */
  hovered?: NuiCaptionPart;
  /** Draws that button pressed (close pressed is `caption-close` at 90 per cent over the ground). Unknown values are `'none'`. Default `'none'`. */
  pressed?: NuiCaptionPart;
  /** Accessible name of the group. Invisible text falls back to the default. Default `'Window controls'`. */
  label?: string;
  /** `false` draws maximize (or restore) disabled, as Windows does for a window that cannot be resized (the launcher, a fixed 880 by 600): the glyph in `titlebar-inactive-foreground`, no hover fill, no tooltip, `aria-disabled="true"`, and no action. The width stays three buttons. Accepts `"true"` / `"false"`. Default `true`. */
  maximizable?: NuiBool;
  /** @deprecated The British name of `maximizable` (ADR-0013), read only when `maximizable` is not given. */
  maximisable?: NuiBool;
  /** Called with the button's action when one is clicked. A value that is not a function is ignored. */
  onAction?: (name: NuiCaptionAction) => void;
}
/** The window's caption buttons (TITLEBAR.md §4.1). The buttons are out of the Tab order (`tabindex="-1"`), as Windows' own are; each shows its name in a tooltip after the kit's delay, and Escape or a press hides it. */
export declare function CaptionButtons(props: CaptionButtonsProps): React.ReactElement;

export interface WindowControlsProps extends Omit<CaptionButtonsProps, 'platform'> {
  /** The old platform names: `mac` (and `macos`) draw the three circles, `windows` the caption buttons. Default `'mac'`. */
  platform?: 'mac' | 'macos' | 'windows';
}
/** The old name of CaptionButtons, kept so screens that mount it keep working. Its 28px rounded Windows buttons are retired: `platform="windows"` draws the real caption buttons. The root keeps `data-slot="window-controls"`. */
export declare function WindowControls(props: WindowControlsProps): React.ReactElement;

/** One board tab in the title bar. Only the object's own fields are read. */
export interface NuiTitleBarTab {
  /** Stable id the bar reports back in `select-tab`, `close-tab` and the drag actions. A string or finite number, invisible characters removed, at most 200 characters. Default `tab-1`, `tab-2` and so on by position. */
  id?: string | number;
  /** The board's name, in a `<bdi>`, cut with an ellipsis. At most 500 characters; blank text reads "Untitled board". */
  title?: string;
  /** Used as the title when `title` is absent. */
  label?: string;
  /** The project, for the tooltip ("Planning · Japan trip 2027") and the tab's description. At most 200 characters. */
  project?: string;
  /** A kit icon name, drawn at `md` (18), filled on the selected tab. Default `'board'`. */
  icon?: string;
  /** The selected board. The first active tab wins; it is always among the tabs drawn. */
  active?: boolean | 'true' | 'false';
  /** Unsaved changes: an 8px dot in the close slot, or on the icon of a tab too narrow for the slot. */
  dirty?: boolean | 'true' | 'false';
  /** Who is working on the board: the icon becomes `sparkles` in the `assistant` color, breathing (still under reduced motion), and the tooltip and description add "The board agent is working on this board" or "An agent is working on this board". `true` (and `"true"`) is `'assistant'`; anything else is `'none'`. */
  working?: NuiTitleBarWorking | boolean | 'true' | 'false';
}

/** Who is working on a board: nobody, an agent, or the board agent. */
export type NuiTitleBarWorking = 'none' | 'agent' | 'assistant';

/** The board the switcher names (the switcher layout). Only the object's own fields are read. */
export interface NuiTitleBarBoard {
  /** The board's id, for the app's own use. A string or finite number, invisible characters removed, at most 200 characters. */
  id?: string | number;
  /** The board's name, in `foreground`, in a `<bdi>`, ending in an ellipsis. At most 500 characters; blank text reads "Untitled board". */
  title?: string;
  /** A kit or `ms:` icon name, drawn at `md` (18) at the switcher's start. A name Icon cannot draw (`__proto__`, `constructor`) draws Icon's dashed placeholder. `'none'` keeps the board icon: the switcher's icon never goes. Default `'board'`. */
  icon?: string;
  /** The project, in `muted-foreground` before a slash, in a `<bdi>`. It leaves the switcher first when the path does not fit, and stays in the accessible name and the tooltip. At most 200 characters. */
  project?: string;
  /** Who is working on the board (see `NuiTitleBarTab.working`). Default `'none'`. */
  working?: NuiTitleBarWorking | boolean | 'true' | 'false';
  /** The vault the board is in, which the path (`nav="path"`, BoardBar) names first, in `muted-foreground`. At most 200 characters, on one line. */
  vault?: string;
}

/** The name the title bar reports to `onAction`, with its detail object where it has one. */
export type NuiTitleBarAction =
  | 'main-menu' | 'toggle-navigation' | 'select-home' | 'search' | 'begin-move' | 'toggle-maximize' | 'system-menu' | 'begin-resize' | 'open-drop'
  | 'minimize' | 'maximize' | 'restore' | 'close'
  // The switcher layout, and the path layout (which adds `command`, a row of the default board menu).
  | 'switcher' | 'rename-board' | 'board-menu' | 'rename-commit' | 'rename-cancel' | 'command'
  // The tabs layout.
  | 'new-tab' | 'boards-menu' | 'select-tab' | 'close-tab' | 'tab-menu' | 'drag-tab' | 'drag-end' | 'drop-tab' | 'spring-load';

/** The detail that comes with an action, by name. Coordinates are CSS px in the client area. */
export interface NuiTitleBarDetail {
  'system-menu': { x: number; y: number };
  'select-tab': { id: string };
  'close-tab': { id: string };
  'tab-menu': { id: string; x: number; y: number };
  'drag-tab': { id: string };
  'drag-end': { id: string; dropEffect: string };
  'drop-tab': { id: string; index: number };
  /** Raw data for the app to check: the bar never draws it as markup or follows a URL. At most 1,000 files and 100 URLs; comment lines of a URL list are skipped. `index` (where among the tabs) comes in the tabs layout only. */
  'open-drop': { index?: number; files: File[]; urls: string[] };
  /** A right-click on the switcher (at the pointer), or Shift+F10 or the menu key (at the switcher's lower start corner). */
  'board-menu': { x?: number; y?: number; reason?: string };
  /** A drag rested 500 ms on a tab. Home's id is `'home'`. */
  'spring-load': { id: string };
  'begin-resize': { edge: 'top-left' | 'top' | 'top-right' };
  /** The board's new name, trimmed, at most 500 characters, without direction overrides (Enter, or leaving the field). An empty name reports `rename-cancel` instead. */
  'rename-commit': { title: string };
  'rename-cancel': Record<string, never>;
  /** The switcher's list asks to close: a press outside its popover, or an Escape the list did not take. `switcher` with this detail is the same request as a press on the switcher while the list is open. On the path (`nav="path"`) a press on a part reports `switcher` with that `part`. */
  'switcher': { part?: NuiBoardBarPart; reason?: 'escape' | 'outside' };
  /** The path layout: a row chosen in the default board menu (`Nui.Menu.presets.board`), with its new state for a switch or radio row. */
  'command': { value: string; checked?: boolean };
}

/** The title bar's back part (issue #420, sub-board links): the board this one was opened from. */
export interface NuiTitleBarBack {
  /** The board to go back to, drawn after the arrow and cut with an ellipsis on one line; at most 200 characters are kept, white space collapsed, direction overrides and zero-width characters removed. The button is named "Back to <label>" and its tooltip says the same. Empty, whitespace or not text: "Back". */
  label?: string | number;
  /** Called with no arguments on a press. A value that is not a function is never run, and the button is then inert. The kit binds no keys: the app handles Alt+Up (Cmd+[ on macOS) and the mouse's back button. */
  onBack?: () => void;
  /** Draws the button disabled. Accepts `"true"` / `"false"`. Default `false`. */
  disabled?: NuiBool;
}

/** Props of `TitleBar.Back`, the back part's child form. It draws nothing by itself; the bar reads it. It is found among the bar's children through the canvas's hosts (its wrapper, a branch, a repeat), so a branch needs no Slot round it; one in a closed branch is not read. Before the canvas mounts it, an x-import naming `Nui.TitleBar.Back` is read the same. */
export interface TitleBarBackProps extends NuiTitleBarBack, NuiBaseProps {
  /** `"back"`, the slot it fills. Optional: a TitleBar.Back child is read without it. */
  slot?: string;
  /** The label as text, when `label` is not given: `<Nui.TitleBar.Back>Trip plan</Nui.TitleBar.Back>`. The text inside its elements is read too; nothing else is drawn. */
  children?: React.ReactNode;
  /** Goes on the back button, merged with its own. `className` and `class` follow the bar's classes on the button as well. */
  style?: React.CSSProperties;
}

export interface TitleBarProps extends NuiCommonProps {
  /** The path and `nav="none"` layouts: the back part, a ghost `control-md` Button between Home and the path (`arrow-left` and the label), id `<id>-back`, `aria-keyshortcuts` Alt+ArrowUp (Meta+[ on macOS), tooltip "Back to <label>" with Alt Up (Cmd [ on macOS). Its slot is always reserved in those layouts, `calc(control-md * 4)` (144) wide and `control-md` below `bp-titlebar-compact`, where the arrow is drawn alone, so the path, Search and the caption buttons sit at the same x with it and without it. An object (own fields only), a string (the label, or a JSON object from static markup), `true` (a part named "Back"), or a child: `TitleBar.Back`, a Slot named `back`, or an element with `slot="back"` (its whole text, the text inside its elements too, is the label). `"true"` and `"false"` are read in any case. `false`, `null`, a blank string or anything else draws no button; the slot stays. The switcher, tabs and minimal bars draw no back part. */
  back?: NuiTitleBarBack | string | boolean | React.ReactNode;

  /** How the bar moves between boards. `path` (drop 4b, the default on a board): after Home, the board's path, a BoardBar with `placement="titlebar"`: the vault, the project and the board as ghost parts at `control-md` in the ground colors with `chevron-right` between them (the vault and the project muted, the board strong; the project, then the vault, ellipsize first), the working sign after the board's name, and a More button that opens the board menu; then the drag space, Search and the caption buttons. A press on a part reports `switcher` with `{ part }`, and `switcherList` opens under it; F2 or a double click on the board's name reports `rename-board`, and `renaming` renames it in place through InlineText; More reports `board-menu`, and `openMenu="board"` draws `boardMenu` or the board menu preset. On Home (no board, or `homeActive`) the path is not drawn. `switcher` (Notorious's bar, the default everywhere else, and an option on a board): the main menu, Home and the board switcher, one pill naming the project and the board shown. `none` (drop 4, a board in the floating chrome): the same bar without the switcher, which the BoardBar on the canvas carries; the main menu, Home, the drag space, Search and the caption buttons stay, `board`, `renaming` and `switcherList` are not read, and Home is current only with `homeActive`. Until drop 4 `none` was the minimal bar; that bar is `variant="minimal"` alone now. `tabs` (for other apps on the kit): Home and the board tabs in a scrolling strip, New board and the tab menu. Read with the kit's enum rule; any other value is the default. Default `'path'` when a board is shown (`board` names one and `homeActive` is not set, on the full bar), `'switcher'` otherwise. */
  nav?: 'switcher' | 'tabs' | 'none' | 'path';
  /** `minimal`: the mark, the drag space and the caption buttons only, for the launcher and the launch screen. Home, the switcher or the tabs, and Search are not drawn whatever is passed, whichever `nav` is set; a `title` string (at most 200 characters) is drawn after the mark in muted `text-label`. Default `'full'`. */
  variant?: 'full' | 'minimal';
  /** Draws the mark. With `menu` false it is a decorative AppMark (20) in a `control-md` slot, not a button; `false` draws no mark at all. Default `true`. */
  mark?: NuiBool;
  /** Passed to CaptionButtons: `false` draws maximize disabled (a window that cannot be resized). Default `true`. */
  maximizable?: NuiBool;
  /** @deprecated The British name of `maximizable` (ADR-0013), read only when `maximizable` is not given. */
  maximisable?: NuiBool;
  /** An update is ready: a `space-2` dot in `result` (the signal family, an attention cue; never `ring`, the selection blue) at the main menu button's top end, lifted off it by a `space-0-5` ring of `background`, drawn in an inactive window too. The button's name becomes "Main menu, update ready" and its tooltip adds "Update ready". Drawn only with the main menu button. */
  updateReady?: NuiBool;
  /** Switcher layout: the switcher's list (a BoardSwitcherList), drawn while `switcherOpen` in a Popover (`surface="glass"`, `padding="sm"`) under the switcher, as wide as the list's own `width` (280 to 560, default `switcher-popover-width`, 400). Not drawn by the tabs layout, the minimal bar, or while `renaming`. A press outside it, or an Escape the list does not take, reports `switcher` with `{ reason }`. Also a child: a Slot named `switcherList`, or a BoardSwitcherList with `slot="switcherList"` (its `width` is read inside the canvas wrapper too). */
  switcherList?: React.ReactNode;
  /** Switcher layout, on a board: renaming it in place (drop 4). The board's name in the switcher becomes an InlineText (bare) named "Board name", in the same box and type, its text selected; the switcher draws the editing frame (a `card` fill and a 1px `selection` edge inside it) and is a `div` while it holds the field. Enter or leaving the field reports `rename-commit` with the trimmed title (an empty one reports `rename-cancel`); Escape reports `rename-cancel`; an input method's Enter reports nothing. It wins over an open list. Never a popover since drop 4. */
  renaming?: NuiBool;
  /** The rename field's starting text, at most 500 characters. Default: the board's title. */
  renameValue?: string;
  /** `variant="minimal"`: a line after the mark ("Opening My vault"). */
  title?: string;
  /** The path layout: the vault's name, the path's first part. Default: the `vault` of a `board` object. */
  vault?: string;
  /** The path layout: who is working on the board, drawn as a WorkingIcon after its name and said in the path's description. Default: the board's own `working`. */
  working?: NuiTitleBarWorking | boolean | 'true' | 'false';
  /** The path layout: the Menu to draw while `openMenu` is `'board'`. A kit Menu with no `anchor` or `at` opens under the More button. Without it the bar draws `Nui.Menu.presets.board(menuState)` when 30-surfaces is loaded. Also a child: a Slot named `boardMenu`, or an element with `slot="boardMenu"`. */
  boardMenu?: React.ReactNode;
  /** The host's own content after Home, `space-2` on, out of the drag region, in place of the kit's path, so a screen never places a part over the bar by hand. Filled, it gives the bar the path layout (`data-nav="path"`: its gaps, its drag space and its narrow-window rules) with no nav named, with `nav="none"` and with `nav="path"`, whatever `board` says; a BoardBar `placement="titlebar"` given the id `<id>-path` there has the same part ids as the kit's own path. Not drawn with `nav="switcher"` or `"tabs"`, on the minimal bar, or on Home with the path layout (with `nav="none"` it is drawn on Home too); empty or whitespace draws the kit's path. Text is drawn as text. Also a child: a Slot named `path`, or an element with `slot="path"`. */
  path?: React.ReactNode;
  /** The root element's id. Its parts carry ids derived from it (`Nui.utils.partId`), so a mockup anchors a menu or a popover to a part by id: the main menu button `<id>-menu`, the mark `<id>-mark` (inside that button, or the mark's slot with `menu={false}`), Home `<id>-home`, Search `<id>-search`, and with the path layout the path `<id>-path` and its parts `<id>-path-vault`, `<id>-path-project`, `<id>-path-board` and `<id>-path-more`. An id with a space, a markup character (angle brackets, quotes, a backtick or a backslash), a character that draws nothing or reorders text, or more than 200 characters gives the parts no id. */
  id?: string;
  /** The path layout: the state the default board menu is built from (grid, snap, theme and the rest). Own fields only, at most 64. `open` draws submenus open (`"view/grid"`, up to three levels) and `autoFocus: false` keeps the open menu unfocused, as BoardBar's `menuState` does. */
  menuState?: Record<string, unknown>;
  /** Switcher and path layouts: the board this window shows. An object (own fields only), a string (the title, or a JSON object from static markup, at most 20,000 characters), or `null` or absent for Home. */
  board?: NuiTitleBarBoard | string | null;
  /** Switcher layout: the switcher's list is open: the `sidebar-accent` fill and `aria-expanded="true"`, and `switcherList` is drawn under the switcher. Path layout: `true` opens it from the board, or a part's name (`'vault'`, `'project'`, `'board'`) from that part, and the list hangs under that part. Accepts `"true"` / `"false"`. */
  switcherOpen?: boolean | 'true' | 'false' | NuiBoardBarPart;
  /** Switcher layout: a board file or link is dragged over the bar: the switcher takes the open fill with an inset 2px `selection` edge. The bar also draws it by itself while an accepted drag is over it. Accepts `"true"` / `"false"`. */
  dropTarget?: boolean | 'true' | 'false';
  /** Tabs layout: the open boards, left to right: an array of tab objects or strings (a string is a title), or a pipe, comma or JSON string. At most 10,000 entries are read and 100 drawn; the active board is always drawn, and the rest are counted in the tab menu's tooltip ("12 more boards"). An empty list (`""`, `"[]"`, `"   "` or `[]`) draws Home alone, never a blank tab. Ignored by the switcher layout. */
  tabs?: Array<NuiTitleBarTab | string> | string;
  /** Draws Home. Switcher layout: a ghost `control-md` round button (`house`, filled while Home is shown, `aria-current="page"`, `aria-keyshortcuts="Control+1"`); it reports `select-home`, and nothing while Home is shown. Tabs layout: the Home tab, never closable or draggable. Default `true`. */
  home?: boolean | 'true' | 'false';
  /** Shows Home. Switcher layout: also when `board` is absent. `nav="none"`: only when this is set. Tabs layout: also when no board is active. */
  homeActive?: boolean | 'true' | 'false';
  /** `windows`: the main menu at the left and the caption buttons at the right. `macos`: room for the system's traffic lights at the left (`titlebar-inset-start`, 80), no main menu by default and no caption buttons; the switcher's keys read Meta+O. Default `'windows'`. */
  platform?: Platform;
  /** The window fills the screen: Restore down replaces Maximize and the resize band is not drawn. The hit areas of the main menu, Home and the switcher (the tabs, in the tabs layout) reach 8 up to the top edge. */
  maximized?: boolean | 'true' | 'false';
  /** @deprecated The British name of `maximized` (ADR-0013), read only when `maximized` is not given. */
  maximised?: boolean | 'true' | 'false';
  /** The window is not in front: every label, icon and glyph in `titlebar-inactive-foreground` (the mark through AppMark's `current` tone), except the working mark and the unsaved dot, with full color back on hover. With `prefers-contrast: more` only the mark and the caption glyphs dim. */
  inactive?: boolean | 'true' | 'false';
  /** `web`: the bar draws CaptionButtons (Windows) or the traffic-light drawing (macOS). `system`: it reserves `captionInset` px for buttons the host draws and draws nothing there. `none`: no buttons and no reserve, for full screen. Default `'web'`. */
  captions?: 'web' | 'system' | 'none';
  /** Width in px of the `captions: 'system'` reserve for the system's buttons, 0 to 400 (larger values clamp). A negative or non-finite value is the default: `titlebar-inset-end` (138) on Windows, `titlebar-inset-start` (80) on macOS. 0 is no reserve (no divider either). With `captions: 'web'` the drawn buttons and lights keep their own width. */
  captionInset?: number | string;
  /** Passed to CaptionButtons. Default `'drawn'`. */
  glyphs?: 'drawn' | 'system';
  /** Height in px, 0 to 16, of a band across the top edge that reports `begin-resize`, for a frameless window whose host draws no resize border there. Not drawn while maximized. Default `0` (none). */
  resizeBand?: number | string;
  /** `css`: the root is `app-region: drag` and every control is `no-drag`. `binding`: no app-region at all; a press, a double-click and a right-click on the drag space report `begin-move`, `toggle-maximize` and `system-menu` instead. Default `'css'`. */
  dragMode?: 'css' | 'binding';
  /** A drag is in progress somewhere in the page: the root turns `no-drag`, because a drag region receives no drop events. The app sets it on its own `dragstart` or the first `dragenter`. */
  dragActive?: boolean | 'true' | 'false';
  /** Draws the app mark as the main menu button ("Main menu", `aria-haspopup="menu"`). Default `true` on Windows, `false` on macOS. */
  menu?: boolean | 'true' | 'false';
  /** The mark's role (ADR-0462 amendment, pending upstream): `menu` (default) is the main menu button; `navigation` makes it the app's navigation button, named by `menuLabel`, with `aria-expanded` from `navigationOpen`, `aria-controls` `navigationId`, no menu popup, reporting `toggle-navigation`. */
  menuRole?: 'menu' | 'navigation';
  /** The navigation button's name and tooltip (plain text, at most 80 characters). Default `Navigation`. */
  menuLabel?: string;
  /** The navigation panel is open: `aria-expanded` on the mark. */
  navigationOpen?: boolean | 'true' | 'false';
  /** The id of the navigation panel, for `aria-controls`. */
  navigationId?: string;
  /** Draws the Search icon button, which reports `search` (the app opens the command palette). Its tooltip shows Ctrl K (⌘ K on macOS); in the switcher layout it ends under Search when Search ends the row (macOS, or no reserve after it), so it stays inside the window. Default `true`. */
  search?: boolean | 'true' | 'false';
  /** Tabs layout: draws the edge fades of a strip that scrolls, for a static mockup. A live strip fades from its own scroll position. */
  overflowing?: boolean | 'true' | 'false';
  /** Tabs layout: the id of the tab being dragged: its slot dims to 40 per cent. An id that names no tab draws nothing. */
  dragging?: string;
  /** Tabs layout: draws the drop marker before the board at this index; the number of boards means the end. A whole number from 0 to the board count; anything else draws none. */
  dropIndex?: number | string;
  /** Draws a part hovered with its tooltip shown at once, for mockups. Path layout: `menu`, `home`, `search`, the caption parts, `vault`, `project`, `board` and `more` (the path's parts are hovered without a tooltip; `switcher` reads as `board`). Switcher layout: `menu`, `home`, `switcher`, `search`, `minimize`, `maximize`, `close` (the deprecated `minimise` and `maximise` are read as `minimize` and `maximize`). Tabs layout: `menu`, `home`, `new`, `search`, `boards`, the caption parts, or a tab's id. Anything else draws nothing hovered. */
  hovered?: string;
  /** Draws that caption button pressed. Default `'none'`. */
  pressed?: NuiCaptionPart;
  /** Which of the bar's menus is open, for `aria-expanded` and its open look: `main` (the mark), `board` (the board menu behind the path's More button, path layout only), or `boards` (the tab menu, tabs layout only). Default `'none'`. */
  openMenu?: 'none' | 'main' | 'board' | 'boards';
  /** Tabs layout: id of the board's content element, set as each tab's `aria-controls`. */
  panelId?: string;
  /** Text for the bar's polite live region ("Budget closed"), at most 300 characters. */
  announce?: string;
  /** Accessible name of the `header`. Default `'Title bar'`. */
  label?: string;
  /** Called with what the person did and, for some names, a detail object (`NuiTitleBarDetail`). A value that is not a function is ignored, never run. */
  onAction?: (name: NuiTitleBarAction, detail?: NuiTitleBarDetail[keyof NuiTitleBarDetail]) => void;
}
/** The Notorious title bar (TITLEBAR.md): one row of `topbar-height` (52) on the ground, built to flows/titlebar.md. On a board the default is the path layout (`nav="path"`): the main menu, Home, the board's path (vault, project and board, the working sign and More, drawn by BoardBar with `placement="titlebar"`), the drag space, Search, the divider and the caption buttons. The switcher layout (the default on Home), left to right: the main menu (8 from the edge), Home and the board switcher `space-2` apart, the drag space (at least `titlebar-min-drag`, 48), Search, a 1 by 20 divider with `space-3` either side, and the caption buttons: 343 of fixed parts. The switcher is a ghost `control-md` pill, at most `switcher-max-width` (480), padded 14 at each end, its icon, names and chevron `space-2` apart; when the path does not fit, the project leaves (a ResizeObserver sets `data-project-hidden`), then the board's name ellipsizes. It is named by the full path, `aria-haspopup="dialog"`, `aria-keyshortcuts="Control+O F2 Shift+F10"`, and described as "Switch board". A primary press, Enter, Space or Down report `switcher`; F2 or a double-click on the name `rename-board`; a right-click, Shift+F10 or the menu key `board-menu`; a middle press is canceled. The tabs layout (`nav="tabs"`) keeps the tab strip, `tab-min-width` 128 to `tab-max-width` 200, New board and the tab menu, and below 672px of bar width shows Home, the selected board and the tab menu only. The bar holds no app state: it draws its props and reports through `onAction`. */
export declare function TitleBar(props: TitleBarProps): React.ReactElement;
export declare namespace TitleBar {
  /** The back part as a child: `<Nui.TitleBar.Back label="Trip plan" onBack={goBack} />`. The `back` prop wins over it. */
  function Back(props: TitleBarBackProps): null;
}

/** One level of a breadcrumb: a string, or an object with a link target. */
export type NuiCrumb = string | { label: React.ReactNode; href?: string };

export interface BreadcrumbProps extends NuiCommonProps {
  /** The path, first level first: an array, or a pipe-separated string `"Japan trip 2027|Planning"`. Each level is a `control-md` (36) item in `text-body-medium`. More than four levels fold the middle into an ellipsis (`md`, 18). Items with no visible text are skipped, and `javascript:` or `data:` links are dropped. */
  items?: NuiCrumb[] | string;
  /** The last level becomes a button with a `sm` (16) chevron (`aria-haspopup="menu"`), for switching boards. Accepts `"true"` / `"false"`. */
  switcher?: boolean | 'true' | 'false';
  /** A kit or `ms:` icon name drawn plain at `md` (18) before the first level (the project); that crumb then starts 14 from its edge (`control-padding-x-md` less `space-0-5`). `'none'` draws none. */
  icon?: string;
  /** Colors that icon (`tone-<tone>-fg`); without it the icon is `muted-foreground`. */
  tone?: NuiTone;
  /** Accessible name of the `nav` landmark. Default `'Breadcrumb'`. */
  label?: string;
}
export declare function Breadcrumb(props: BreadcrumbProps): React.ReactElement;

export interface SearchTriggerProps extends NuiCommonProps {
  /** The text shown where a query would go, in `muted-foreground`. Also the button's accessible name. Default `'Search'`. */
  placeholder?: string;
  /** Shortcut drawn as key caps at the end, in the platform's words, and exposed as `aria-keyshortcuts`. `Mod` is Ctrl on Windows and ⌘ on macOS. An empty string hides it. Default `'Mod K'` (Ctrl K). */
  kbd?: string;
  /** Which words the key caps use. Default `'windows'`. */
  platform?: Platform;
  /** Width: a number of px (clamped to 120 to 960), `"240px"`, or a percentage such as `"100%"`. Without it the trigger is at least 192 wide. An explicit width replaces that floor (`150` draws 150px). A pixel width holds its size in a crowded flex row; a percentage fills its container and shrinks with it. Any other value is ignored. Ignored when `compact`. */
  width?: number | string;
  /** Button style it is drawn in: `outline` on the ground, `ghost` for a quieter bar, `glass` over the canvas. Default `'outline'`. */
  variant?: 'outline' | 'ghost' | 'glass';
  /** Draws a `control-md` (36) icon button instead of the field: named by the placeholder, with the shortcut in its tooltip ("Search, Ctrl K"). */
  compact?: boolean | 'true' | 'false';
  /** Opens the command palette. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** Used as the placeholder when `placeholder` is not given (text only). */
  children?: React.ReactNode;
}
/** A kit Button laid out like a field, `control-md` (36) high with a `md` (18) search icon. Its root keeps Button's `data-slot="button"` and adds `data-component="search-trigger"`. The title bar has its own Search icon button; this is for search inside a page. */
export declare function SearchTrigger(props: SearchTriggerProps): React.ReactElement;

export interface SidebarGroupProps extends NuiCommonProps {
  /** The group label, in `text-group-label` and `muted-foreground`, sentence case ("Projects", "This project"), on a `control-sm` (32) header. It names the group for assistive technology. */
  label?: React.ReactNode;
  /** A control at the right of the label. A string becomes a ghost `icon-sm` plus Button named by that string (`"New project"`), its glyph lined up with the text edge; a node is used as it is. */
  action?: React.ReactNode;
  /** The collapsed sidebar (`sidebar-width-collapsed`, 56): the header is not drawn and the label stays as the group's name. The action stays, above the rows (`data-action="true"`, `space-1` from them): a string action as a ghost `icon` (36) plus Button, a kit Button given as a node as an `icon` Button, each named by its label or text (the text inside its children too) with that name as its tooltip (`title`); a Button with no icon takes `plus`. So an empty project list keeps New project in the rail. A group drawn in a Sidebar's rail is collapsed whatever this says. Accepts `"true"` / `"false"`. */
  collapsed?: boolean | 'true' | 'false';
  /** Shown when the group has no items: a `text-small` line in `muted-foreground`, `control-lg` (40) high, lined up with the items' labels ("No projects"). The group's action stays. Not drawn in the collapsed rail. */
  emptyText?: React.ReactNode;
  /** The SidebarItems, `space-1` (4) apart, so 40 rows sit 44 apart. At most 200 render. */
  children?: React.ReactNode;
}
/** A labeled run of sidebar rows: a `control-sm` (32) header padded `row-padding-x` (12), the rows, and `space-5` (20) after the group. */
export declare function SidebarGroup(props: SidebarGroupProps): React.ReactElement;

export interface SidebarItemProps extends NuiCommonProps {
  /** A kit or `ms:` icon name, plain at `md` (18) in `muted-foreground`, `leading-gap` (12) before the label; on the active row `foreground` and filled. `'none'` draws no icon and no gap (the collapsed rail always draws one). */
  icon?: string;
  /** Colors the icon (`tone-<tone>-fg`, a project's color), filled on the active row; with no icon it draws an 18 `dot`. */
  tone?: NuiTone;
  /** The item text, in `text-body-medium`. `children` is used when `label` is absent. */
  label?: React.ReactNode;
  /** The current page: `sidebar-accent` fill and `aria-current="page"`. Accepts `"true"` / `"false"`. */
  active?: boolean | 'true' | 'false';
  /** A count at the right, in `text-mono-small` (e.g. `11` notes), right-aligned, at most 96px wide. It shortens before the label does. */
  count?: number | string;
  /** A shortcut at the right, drawn as `sm` key caps in the platform's words (`"Mod 1"` is Ctrl 1 on Windows). When the row is too narrow it drops whole caps from the end, never half of one; when not even the first fits, none shows. Also named in `aria-keyshortcuts` (`Control+1`) unless that is given or a part is not a key. */
  kbd?: string;
  /** Which words the key caps use. Default `'windows'`. */
  platform?: Platform;
  /** Any node at the right end, after the count and key caps (a Badge, a small icon button). A string is drawn as a muted `text-caption` cut with an ellipsis. Like the count and key caps, it shortens before the label, which keeps at least half the row. A control (a Button, a button, a link with an href) is secondary: hidden until the row is hovered, focused or active, and the row becomes a group whose label is the row's button. */
  trailing?: React.ReactNode;
  /** Draws a More button (ghost `icon-sm` 32, `ellipsis`, `aria-haspopup="menu"`) over the row's end, 4 in from its end and top. A function is its click handler; otherwise the kit's boolean reading of markup decides (`"true"` draws it, `"false"` does not) and a string is never run. With `reveal="hover"` it shows on hover, focus, while the row is active or while its menu is open, and the count, key caps and a text trailing fade out beneath it, so it never shortens the label. Never drawn in the collapsed rail. */
  menu?: (() => void) | boolean | 'true' | 'false';
  /** The More button's menu is open: `aria-expanded="true"`, and the button stays on show. Accepts `"true"` / `"false"`. */
  menuOpen?: boolean | 'true' | 'false';
  /** The More button's accessible name. Default "More actions for {label}" (120 characters of the label at most, invisible and direction characters removed), or "More actions" with no text label. */
  menuLabel?: string;
  /** `hover` (the default) hides the More button and a trailing control until the row is reached for; `always` shows them, and the row keeps the More button's room at its end. */
  reveal?: NuiReveal;
  /** Nesting level, 0 to 4: each level indents by `icon-md` plus `leading-gap` (30), so a child's icon sits under its parent's label. Default `0`. */
  depth?: number | string;
  /** The collapsed sidebar: a `control-lg` (40) square with the icon only (`dot` when there is none), the label kept as its accessible name and tooltip, for the 56px rail. A row drawn in a Sidebar's rail is collapsed whatever this says, and drops its `id`. Accepts `"true"` / `"false"`. */
  collapsed?: boolean | 'true' | 'false';
  /** Renders an `a` with this target instead of a `button`. Script and data URLs are dropped. */
  href?: string;
  /** Link target, when `href` is set. */
  target?: string;
  /** Link relation, when `href` is set. */
  rel?: string;
  /** Dims the item to 50% and makes it inert. */
  disabled?: boolean | 'true' | 'false';
  /** The row opens a menu (the vault switcher, recipe 8.11): a trailing `chevrons-up-down` `sm` in `muted-foreground`, the row a `button` (`href` ignored) with `aria-haspopup="menu"`. It holds no control of its own, so `menu` and a trailing control are not drawn. In the rail it is a square with the name as its tooltip. */
  popup?: NuiBool;
  /** With `popup`: its menu is open, `aria-expanded="true"` and the `sidebar-accent` fill. */
  expanded?: NuiBool;
  /** Renaming in place (F2): the label becomes an InlineText (drop 4) named "Name of {label}", in the label's own box and type, the name selected, so the name does not move; the row draws the editing frame (a `card` fill and a 1px `selection` edge inside its radius). Enter or leaving the field calls `onRename` with the trimmed name (at most 500 characters, without direction overrides); Escape, or an empty name, calls `onRenameCancel`; an input method's Enter calls neither. Escape stops there, so a dialog or the canvas behind does not close. When the field closes, focus goes back to the row. Not drawn in the rail or while disabled. */
  editing?: NuiBool;
  onRename?: (label: string) => void;
  onRenameCancel?: () => void;
  /** Being dragged: drawn at 40%, its place kept. */
  dragging?: NuiBool;
  /** Where a dragged item would land: a `stroke-emphasis` line in `ring`, centered in the `space-1` gap above (`before`) or below (`after`), inset `row-padding-x`. Default `'none'`. */
  dropPosition?: 'none' | 'before' | 'after';
  /** Alt Up and Alt Down reorder from the keyboard: called with -1 or 1, and announced in `aria-keyshortcuts` beside the row's own shortcut. */
  onMove?: (direction: -1 | 1) => void;
  /** Click handler. */
  onClick?: React.MouseEventHandler<HTMLElement>;
  /** The item text, when `label` is not given. */
  children?: React.ReactNode;
}
/** A sidebar row, `control-lg` (40) high with `radius-lg` (10) corners, padded `row-padding-x` (12). A row with a menu or a trailing control is a `div` group (`data-split="true"`) whose label is its `button` or `a`, stretched over the row; any other row is one `button` or `a`. */
export declare function SidebarItem(props: SidebarItemProps): React.ReactElement;

export interface SidebarProps extends NuiCommonProps {
  /** `'auto'`: full at or above `bp-sidebar-full` (1024), the rail from `bp-narrow` (760), hidden below. `true`: always the rail. `false`: always full. Anything else (`"constructor"`) is read as the kit reads a boolean, so it is full. Default `'auto'`. */
  collapsed?: NuiBool | 'auto';
  /** Below `bp-narrow`, draws the full sidebar as a drawer over the page (Page's menu button sets it): `position: absolute` in the workspace, full height, `sidebar-width`, on `background`, padded `space-3`, `shadow-overlay`, its end corners `radius-2xl`, `z-panel`, `data-overlay`. Only with `collapsed="auto"`. Opening moves focus to the drawer's first control; closing returns focus that was in it (or had fallen to the page) to the control that opened it. */
  open?: NuiBool;
  /** Above the groups, `space-3` before the first: the vault switcher (a SidebarItem `popup`, recipe 8.11) or Settings' Back. In the full form a kit Button here keeps its own width at the start (the part class `nui-sidebar__button`); in the rail a SidebarItem is drawn `collapsed` and a Button as an icon button named by its text (the text inside its children too), that name its tooltip; a Button with no icon takes `dot`. Also a child: a Slot named `header`, or `slot="header"`. */
  header?: React.ReactNode;
  /** Pinned to the bottom (Settings). The rail draws its SidebarItems collapsed and its Buttons as icon buttons, as in the header. Also a child: a Slot named `footer`, or `slot="footer"`. */
  footer?: React.ReactNode;
  /** Name of the `nav` landmark. Default `'Sidebar'`. */
  label?: string;
  /** The drawer asks to close: Escape inside it, or a press outside it (a press on the control whose `aria-controls` names this sidebar's `id` is not outside: it toggles the drawer itself). */
  onClose?: (reason: 'escape' | 'outside') => void;
  /** SidebarGroups of SidebarItems. At most 20 groups; whitespace text between children (canvas markup's line breaks) is left out and takes no place. */
  children?: React.ReactNode;
}
/** The app's sidebar on the ground: a `nav`, `flex: none`, a column scrolling on its own, padded `space-2` at the sides and `space-3` at the top. Full: `sidebar-width` (280). Rail: `sidebar-width-collapsed` (56), items centered. With `'auto'` it draws the full form and a rail copy (every SidebarGroup and SidebarItem inside it collapsed and without its `id`, through a context, so rows placed on a canvas inside their wrappers are collapsed too), and CSS shows the one that fits; the other is `display: none`, so one copy is in the accessibility tree. */
export declare function Sidebar(props: SidebarProps): React.ReactElement;

export interface PageProps extends Omit<NuiCommonProps, 'title'> {
  /** An `h1`, in a `bdi`; it names the `main`. */
  title?: React.ReactNode;
  /** `display` (36/44) for a project; `title-lg` (28/36) for a Settings section or a Home view. Default `'display'`. */
  titleSize?: 'display' | 'title-lg';
  /** A caption under the title, `text-caption` `muted-foreground` ("4 boards · 11 notes · edited 2 hours ago"). */
  meta?: React.ReactNode;
  /** A line under the title, `text-small` `muted-foreground`. */
  description?: React.ReactNode;
  /** Controls at the header's end, `space-3` apart. */
  actions?: React.ReactNode;
  /** Makes the title a button (click to rename): the title stays its name, described by "Rename" (a `hidden` element, so the heading's name is the title alone), which its tooltip shows on hover and keyboard focus. When the rename field closes, focus goes back to the title button. */
  onTitleClick?: () => void;
  /** The title becomes an InlineText (drop 4) named "Name", in the title's own type style and box (it wraps as the title wraps and takes its text's width), its text selected, so the header does not move; the hidden `h1` keeps naming the `main`. Enter or leaving the field calls `onRename` with the trimmed title (at most 500 characters, without direction overrides); Escape, or an empty title, calls `onRenameCancel`; an input method's Enter calls neither. */
  titleEditing?: NuiBool;
  onRename?: (title: string) => void;
  onRenameCancel?: () => void;
  /** A ghost `sm` Button with `arrow-left` above the title, its arrow lined up with the title's edge. `true` reads "Back"; a string is its text. */
  back?: string | NuiBool;
  onBack?: () => void;
  /** "Show sidebar" (`panel-left`) above the title. `'auto'` shows it below `bp-narrow` only, where the sidebar is hidden. Default `'auto'`. */
  menuButton?: NuiBool | 'auto';
  /** The Sidebar's id, for the menu button's `aria-controls`. */
  sidebarId?: string;
  /** Its drawer is open (`aria-expanded`). */
  sidebarOpen?: NuiBool;
  onMenu?: () => void;
  /** `full`: padding `page-padding` (40). `column`: the same padding, the content in a centered column of at most `page-column-width` (Settings). Default `'full'`. */
  variant?: 'full' | 'column';
  /** Toasts, stacked upward at the bottom end, `space-5` in, `space-2` apart, `z-toast`. */
  toasts?: React.ReactNode;
  /** The page's regions, `region-gap` (40) apart. */
  children?: React.ReactNode;
}
/** The lifted page beside the sidebar (Home, its views, Settings): a `div` with `nui-lifted`, `flex: 1 1 0`, holding a `main` that scrolls on its own, padded `page-padding`, its regions `region-gap` apart. The header is a wrapping row aligned to the bottom, `space-5` apart: the menu button, Back, the title and its caption or line at the start (`space-1-5` apart), the actions at the end. */
export declare function Page(props: PageProps): React.ReactElement;

/** One board in the switcher's list. Every field is read own-property only. */
export interface NuiSwitcherBoard {
  /** Reported by `open` and `highlight`. A row without one is skipped. */
  id?: string;
  /** The board's name, in a `bdi`, at most 500 characters. Empty reads "Untitled board". */
  title?: string;
  /** A kit or `ms:` icon name. Default `'board'`. A name Icon cannot draw (an unregistered `ms:` name, `__proto__`, `constructor`) draws Icon's dashed placeholder. */
  icon?: string;
  /** The board's project, after its name (not drawn in the project section). */
  project?: string;
  /** The board this window shows: a selected row (drop 4: `selection-soft`, the `check` at its end in `selection`), and "current board" in its description. */
  current?: NuiBool;
  /** Who is working on it: the icon becomes WorkingIcon (sparkles breathing), and the description says so. Default `'none'`. */
  working?: 'none' | 'agent' | 'assistant';
}

export type NuiSwitcherAction = 'query' | 'highlight' | 'open' | 'new-board' | 'all-projects' | 'close';

export interface BoardSwitcherListProps extends NuiCommonProps {
  /** The field's text. When it is not empty, `results` replaces the two sections. At most 500 characters are read. Absent, the field keeps its own text and still reports `query`. */
  query?: string;
  /** Recent boards, newest first: a list or a JSON string. At most 8 drawn. */
  recent?: NuiSwitcherBoard[] | string;
  /** "Boards in this project": `{ name, boards }` in the project's order, or that object as JSON. `null` or absent leaves the section out. At most 500 drawn. */
  project?: { name?: string; boards?: NuiSwitcherBoard[] | string } | string | null;
  /** The boards matching `query`, in the app's order, as one list "Boards", each row with its project. At most 200 drawn, then "Keep typing to narrow the list". The kit never filters or sorts. */
  results?: NuiSwitcherBoard[] | string;
  /** The highlighted row's id. An id naming no drawn row highlights nothing. A board listed twice keeps the highlight on the row the keys moved to. */
  highlight?: string;
  /** `search`: the field, the lists and the footer. `walk` (Ctrl Tab held): Recent boards only, no field, no footer. Default `'search'`. */
  mode?: 'search' | 'walk';
  /** Width in px, 280 to 560. Default `switcher-popover-width` (400). TitleBar sizes its popover by it. */
  width?: NuiNumberish;
  /** How New board's key cap reads ("Ctrl T", or ⌘ T on macOS). Default `'windows'`. */
  platform?: Platform;
  /** The dialog's name. Default `'Switch board'`. */
  label?: string;
  /** What the person did: `query` {text} on every input; `highlight` {id} (Up, Down, pointer movement); `open` {id, newWindow} (Enter or a click; `newWindow` for Ctrl Enter, Ctrl click and a middle click); `new-board`; `all-projects`; `close` (Escape). A value that is not a function is ignored. */
  onAction?: (name: NuiSwitcherAction, detail?: { text?: string; id?: string; newWindow?: boolean }) => void;
  /** Row menus (drop 4, issue #31): every row gains a More button (a ghost `control-sm` square at its end, shown on hover, on the highlighted row, on the current row and while its menu is open; `aria-haspopup="menu"`, `aria-expanded`), and a right-click on a row, or Shift+F10 or the menu key in the field while a row is highlighted, asks for that board's menu. Called with the board's id and where to open the menu: the More button (pass it to Menu's `anchor`) or the pointer's `{ x, y }` in viewport pixels (pass it to Menu's `at`). The host opens `Nui.Menu.presets.board` for that board. The button takes no Tab stop (the field keeps focus, as the combobox pattern has it). A value that is not a function draws no button. */
  onRowMenu?: (boardId: string, anchor: HTMLElement | { x: number; y: number }) => void;
  /** The id of the board whose row menu is open: its More button stays on show with `aria-expanded="true"`. */
  rowMenuOpen?: string;
}
/** The board switcher's list (flows/titlebar.md 5.3), drawn in TitleBar's `switcherList`. A non-modal `dialog`: the field is the combobox (`aria-activedescendant` names the highlighted row), the `listbox` holds one `group` per section, New board and All projects are buttons after it, and a polite live region says "{n} boards", "No boards match" or, in the walk, the board reached. Up and Down stop at the first and the last row. The field has focus on mount in `search` mode. */
export declare function BoardSwitcherList(props: BoardSwitcherListProps): React.ReactElement;

export type NuiBoardBarPart = 'vault' | 'project' | 'board';

export type NuiBoardBarAction = 'switcher' | 'rename-board' | 'rename-commit' | 'rename-cancel' | 'board-menu' | 'command' | 'export';

/** The detail that comes with a BoardBar action, by name. Coordinates are CSS px in the viewport. */
export interface NuiBoardBarDetail {
  /** A press on a part of the path (`part`), or the list asking to close (`reason`: a press outside its popover, or an Escape the list did not take). Both are the same request: the host toggles `switcherOpen`. */
  'switcher': { part?: NuiBoardBarPart; reason?: 'escape' | 'outside' };
  /** The board's new name: trimmed, at most 500 characters, without direction overrides. An empty name reports `rename-cancel` instead. */
  'rename-commit': { title: string };
  'rename-cancel': Record<string, never>;
  'rename-board': Record<string, never>;
  /** The More button (no detail), a right-click on the path (`x`, `y` at the pointer), Shift+F10 or the menu key on a part (`x`, `y` at its lower start corner), or the open menu asking to close (`reason`). */
  'board-menu': { x?: number; y?: number; reason?: string };
  /** A row chosen in the default board menu: its value (`board.rename`, `view.grid.lines`), and for a switch or radio row its new state. */
  'command': { value: string; checked?: boolean };
  'export': Record<string, never>;
}

export interface BoardBarProps extends NuiCommonProps, NuiInlineEditProps<'title'> {
  /** The root element's id. The parts carry `<id>-vault`, `<id>-project`, `<id>-board` (also while renaming) and `<id>-more` in every placement (`Nui.utils.partId`), so a mockup can anchor a menu or a list to a part by id. An id with a space, a markup character (angle brackets, quotes, a backtick or a backslash), a character that draws nothing or reorders text, or more than 200 characters gives the parts no id. */
  id?: string;
  /** The vault's name, the path's first part, in `muted-foreground`. At most 200 characters, on one line. Default: the `vault` of a `board` object. Not drawn when empty. */
  vault?: string;
  /** The project's name, after the vault, in `muted-foreground`. At most 200 characters. Default: the `project` of a `board` object. Not drawn when empty. */
  project?: string;
  /** Who is working on the board: a WorkingIcon (md, the assistant color, breathing) after its name, and "An agent is working on this board" or "The board agent is working on this board" in the path's description. `true` is the assistant. Default: the board object's `working`, else `'none'`. */
  working?: NuiTitleBarWorking | boolean | 'true' | 'false';
  /** Draws a part hovered, for mockups: `'vault'`, `'project'`, `'board'` or `'more'`. Anything else hovers nothing. */
  hovered?: NuiBoardBarPart | 'more';
  /** A part drawn with its list open while the host draws the list itself (drop 4: the canvas's own switcher list under the title bar path), so the bar draws no list of its own: `'switcher'` (or `true`) is the board's part, `'vault'`, `'project'` and `'board'` name theirs; a part the bar does not draw is the board's. The part looks as it does over the bar's own open list (`aria-expanded="true"`, the open fill, `data-pressed`, and in the title bar the `--nui-board-bar-open` anchor name a host's Popover can hang from), and the bar says `data-pressed`. Renaming, `menuOpen` and `switcherOpen` win over it. Anything else presses nothing. */
  pressed?: NuiBoardBarPart | 'switcher' | boolean;
  /** The board: its name, or an object (own fields only; `title`, `project`, `vault` and `working` are read), or that object as JSON from markup. Drawn in `foreground` at weight 600. Empty or absent reads "Untitled board". */
  board?: NuiTitleBarBoard | string | null;
  /** The switcher's list is open, under the bar: `true` (opened from the board), or the part it was opened from (`'vault'`, `'project'`, `'board'`), whose button carries `aria-expanded="true"` and the open fill. */
  switcherOpen?: NuiBool | NuiBoardBarPart;
  /** The switcher's list (a BoardSwitcherList), drawn while `switcherOpen` in a glass Popover under the bar, as wide as the list's own `width` (280 to 560, default 400): the same contract as TitleBar's `switcherList`. Also a child: a Slot named `switcherList`, or an element with `slot="switcherList"`. */
  switcherList?: React.ReactNode;
  /** Renaming the board in place: its name becomes an InlineText (bare) named "Board name" in the same box and type as the Button it replaces, its text selected, with a 1px `selection` edge and a `card` fill. Enter or leaving the field reports `rename-commit`; Escape reports `rename-cancel`; an input method's Enter reports nothing. It wins over an open menu or list. */
  renaming?: NuiBool;
  /** The rename field's starting text, at most 500 characters. Default: the board's name. */
  renameValue?: string;
  /** The inline editing contract every text component shares (SPEC.md section 6): `'title'` or `true` renames the board's name in place, as `renaming` does. `onCommit('title', value)`, `onCancel('title')` and `onEditRequest('title')` are called at the same moments `onAction` reports `rename-commit`, `rename-cancel` and `rename-board` (F2 or a double click on the name), so a host can use either. */
  editing?: Exclude<NuiInlineEditProps<'title'>['editing'], undefined>;
  /** The board menu is open: the More button is pressed (`aria-expanded="true"`), and the bar draws `menu`, or by default a Menu of `Nui.Menu.presets.board(menuState)` under the More button (when 30-surfaces is loaded). It wins over an open list. */
  menuOpen?: NuiBool;
  /** The Menu to draw while `menuOpen`. A kit Menu with no `anchor` or `at` of its own opens under the More button (`anchor="--nui-board-bar-more"`, `bottom-start`). Also a child: a Slot named `menu`, or an element with `slot="menu"`. */
  menu?: React.ReactNode;
  /** The state the default board menu is built from (`Nui.Menu.presets.board`): grid, snap, theme and the rest. Own fields only, at most 64; the bar's `platform` unless it names one. `open` draws submenus open (`"view/grid"`, `"board/export"`, or one word such as `"grid"` or `"export"` for the submenu wherever it sits, up to three levels), so a screen opens one and keeps the bar's `command` wiring instead of passing its own Menu; `autoFocus: false` keeps the open menu from taking focus, for static mockups (it takes focus by default, as from the More button). */
  menuState?: Record<string, unknown>;
  /** Controls after the More button (and Export), `space-0-5` apart. Also a child: a Slot named `actions`, or an element with `slot="actions"`. */
  actions?: React.ReactNode;
  /** Draws the Export button (a ghost icon `control-sm` with `upload`), which reports `export`. Default `false`. */
  exportButton?: NuiBool;
  /** Draws the Clover mark (an AppMark, 20) in a `control-sm` square at the start, decorative. Never drawn with `placement="titlebar"`, where the title bar has its own. Default `true`. */
  mark?: NuiBool;
  /** `canvas` floats the bar `space-3` in from its positioned container's top and start edges (`z-float`), a card pill on the board; `titlebar` (drop 4b) draws the same parts flat inline, as TitleBar's `nav="path"` does: no card, radius, shadow, padding or mark, the parts ghost Buttons at `control-md` (36) in `text-body-medium` on the ground, More an icon `control-md`, colors from the title bar (`--nui-title-bar-muted`, `--nui-title-bar-strong`), hover `accent-on-ground`, open `sidebar-accent`, and the list under the part pressed; `static` is the pill in the flow. `top-start` is the older name of `canvas`. Default `'canvas'`. */
  placement?: 'canvas' | 'titlebar' | 'static' | 'top-start';
  /** How shortcuts read in the default board menu. Default `'windows'`. */
  platform?: Platform;
  /** The group's accessible name. Default `'Board'`. */
  label?: string;
  /** Called with what the person did and, for some names, a detail (`NuiBoardBarDetail`). A value that is not a function is ignored, never run. */
  onAction?: (name: NuiBoardBarAction, detail?: NuiBoardBarDetail[keyof NuiBoardBarDetail]) => void;
}
/** The board bar (drop 4, decision 4j; drop 4b; TITLEBAR.md section 8.5): the board's path and its menu, one implementation drawn two ways. On a board the title bar carries it (TitleBar `nav="path"` draws a BoardBar with `placement="titlebar"`), and the canvas has no board pill. With `placement="canvas"` (the default) it is the reference whiteboard's board pill in the Notorious design, a card panel floating at the canvas's top start, `control-lg` (40) high (`space-1`, a `control-sm` row, `space-1`; the 1px `border` drawn as an inset shadow), its parts `space-0-5` apart: the Clover mark, the path (vault, project and board, each a ghost Button sm with `chevron-right` between them; the project, then the vault, ellipsize first), a More button (`ellipsis`, "Board menu", `aria-haspopup="menu"`), the optional Export button and the actions slot. A press, Enter, Space or Down on a part reports `switcher` with the part; F2 or a double click on the board's name reports `rename-board`; a right-click, Shift+F10 or the menu key on a part reports `board-menu` with a point. The working sign follows the board's name. A host that floats it on the canvas draws the TitleBar with `nav="none"`, so nothing is drawn twice. The bar holds no state. */
export declare function BoardBar(props: BoardBarProps): React.ReactElement;

export interface PanelHeaderProps extends Omit<NuiCommonProps, 'title'> {
  /** The panel title, in `text-title` (an `h2`). Text children are used when `title` is absent. With no title no heading is drawn (never an empty `h2`). */
  title?: React.ReactNode;
  /** A muted line under the title, in `text-small`: one line, ending in an ellipsis when longer. */
  description?: React.ReactNode;
  /** Shows the circular outline close button (`control-md` 36, 1px `border-strong`). Default `true`. */
  closable?: boolean | 'true' | 'false';
  /** Called when the close button is pressed. */
  onClose?: React.MouseEventHandler<HTMLButtonElement>;
  /** Accessible name of the close button. Default `'Close panel'`. */
  closeLabel?: string;
  /** Controls before the close button, `space-2` (8) apart. Element children are added here too, so canvas markup can nest buttons in the header. */
  actions?: React.ReactNode;
  /** A kit or `ms:` icon name drawn plain at `md` (18) before the title, centered against the 36 close button (9 above and below); the Thread panel uses `assistant`. No icon unless given. Notorious addition. */
  icon?: string;
  /** Colors that icon (`tone-<tone>-fg`); without it the icon is `muted-foreground`. */
  tone?: NuiTone;
  /** Text: the title (when `title` is absent). Elements: extra actions. */
  children?: React.ReactNode;
}
/** The head of a lifted panel: the icon, the title and the actions `space-4` (16) apart. The actions and the close button stay on show. */
export declare function PanelHeader(props: PanelHeaderProps): React.ReactElement;

export interface EntityHeaderProps extends Omit<NuiCommonProps, 'title'>, NuiInlineEditProps<'title'> {
  /** A kit or `ms:` icon name drawn plain at `md` (18), `leading-gap` (12) before the title and centered on the title's first line. A tone with no icon draws an 18 `dot`; with neither there is no icon, and `'none'` draws none. */
  icon?: string;
  /** Colors the icon (`tone-<tone>-fg`); without it the icon is `muted-foreground`. */
  tone?: NuiTone;
  /** The entity's name (the selected note, table or board), in `text-heading`, up to two lines. Text children are used when `title` is absent. */
  title?: React.ReactNode;
  /** A muted caption under the name, such as `"Planning · 9 lines"`. */
  subtitle?: React.ReactNode;
  /** A badge after the name. A string becomes a small neutral Badge; a node is used as it is. It is never truncated: when it does not fit beside the name it moves under it, whole. */
  badge?: React.ReactNode;
  /** A control at the right. A string becomes a small ghost Button; a node is used as it is. Element children are added here too. A control a keyboard reaches is hidden until the header is hovered or focused (`reveal`); anything else stays on show. */
  action?: React.ReactNode;
  /** `hover` (the default) hides the action until the header is hovered or focused; `always` shows it. */
  reveal?: NuiReveal;
  /** Text: the title (when `title` is absent). Elements: extra actions. */
  children?: React.ReactNode;
}
/** The selected thing named in the inspector. Its title renames in place (drop 4, the inline editing contract): with `editing` (`'title'` or `true`), `onCommit`, `onCancel` or `onEditRequest`, a text title is drawn through InlineText (`wrap`, named "Title", at most 500 characters), still two lines at most while it is read; a double click, F2 or Enter on it calls `onEditRequest('title')`. A title given as elements is never edited. */
export declare function EntityHeader(props: EntityHeaderProps): React.ReactElement;

export interface SectionProps extends Omit<NuiCommonProps, 'title'> {
  /** The section title, in `text-heading` (an `h3`), on a `control-sm` (32) header. */
  title?: React.ReactNode;
  /** A muted line under the title, in `text-small`. */
  description?: React.ReactNode;
  /** The title is a toggle button (`aria-expanded`) with a `md` (18) chevron, and the content can be folded away. A section without a title cannot fold. Pass `false` where folding makes no sense (a page of one section). Accepts `"true"` / `"false"`. Default `true`. */
  collapsible?: boolean | 'true' | 'false';
  /** Whether a collapsible section starts open. Pressing the title toggles it. Default `true`. */
  open?: boolean | 'true' | 'false';
  /** Called with the new open state when a collapsible section is toggled. */
  onOpenChange?: (open: boolean) => void;
  /** A control at the right of the title. A string becomes a small ghost Button; a node is used as it is. */
  action?: React.ReactNode;
  /** Draws a hairline under the section when another follows it. The last section in its container never has one. Default `true`. */
  divider?: boolean | 'true' | 'false';
  /** `false` adds nothing for what follows the section: no `section-padding` below it and no hairline, so a Button row or a note after it needs no wrapper. Default `true`. */
  rhythm?: boolean | 'true' | 'false';
  /** The fields or rows, `field-gap` (20) apart, `space-4` (16) under the header. */
  children?: React.ReactNode;
}
/** A titled run of fields in a panel, `section-padding` (24) above and below, with a hairline between neighbors. */
export declare function Section(props: SectionProps): React.ReactElement;

export interface PropertyRowProps extends NuiCommonProps {
  /** The property name, left, in `text-small` and `muted-foreground` (it names a read-only value). */
  label?: React.ReactNode;
  /** A kit icon name drawn before the label, `md` (18). */
  icon?: string;
  /** The value, right-aligned in `text-body` on a 24px line, so the label and value read as one line. `children` is used when `value` is absent. With no value the row shows a quiet dash. */
  value?: React.ReactNode;
  /** Draws the value in DM Mono (`text-mono-medium`), for numbers, dates and expressions. */
  mono?: boolean | 'true' | 'false';
  /** Draws the value in the `result` color and DM Mono: use it for a Solve result such as a Total. Notorious addition. */
  result?: boolean | 'true' | 'false';
  /** A muted caption under the label, explaining where the value comes from. */
  hint?: React.ReactNode;
  /** The value, when `value` is not given (a Switch, a Badge). */
  children?: React.ReactNode;
}
/** A label and its value, `space-5` (20) apart, at least `control-sm` (32) high (a 24 line with `space-1` above and below), growing when the value wraps. */
export declare function PropertyRow(props: PropertyRowProps): React.ReactElement;

export interface ChatMessageProps extends Omit<NuiCommonProps, 'role'> {
  /** Who is speaking. `user`: a right-aligned `muted` bubble padded `space-3` by `space-4`. `assistant`: no bubble; the plain `md` `assistant` icon in the `assistant` color, `space-3` before the author's name, above the text. `system`: a line from the app in the thread, with no bubble and no author: the tone's `md` icon, `leading-gap`, the text in `text-small` `foreground`, and the actions `space-2` below; `role="alert"` for `danger`, `role="status"` otherwise. Default `'assistant'`. */
  role?: 'assistant' | 'user' | 'system';
  /** The speaker's name: an agent's own name ("Research agent"). Defaults to "Board agent" for the assistant (to the avatar's name when `avatar` is given); a user message shows none unless given. */
  author?: React.ReactNode;
  /** For `assistant`: an agent speaking. An Avatar 32 (decorative: the author names it) replaces the assistant's plain mark, and `author` defaults to its name. Absent, the board agent is drawn as before. */
  avatar?: NuiPerson;
  /** A system line's icon and color: `info` (`info` in `info`), `warning` (`triangle-alert` in `warning`), `danger` (`circle-alert` in `danger`), `working` (WorkingIcon, decorative), `neutral` (`info` in `muted-foreground`). Default `'neutral'`. */
  tone?: 'neutral' | 'info' | 'warning' | 'danger' | 'working';
  /** Overrides the tone's icon; `'none'` draws none. */
  icon?: string;
  /** A system line's `sm` Buttons under it, `space-2` apart: strings are `outline`. At most 3. */
  actions?: NuiActions;
  /** Called with an action's value (its label when it has none). */
  onAction?: (value: string) => void;
  /** When it was said, in `text-caption` and `muted-foreground` ("18:20", "Yesterday"). */
  time?: React.ReactNode;
  /** The message, in `text-body`. Line breaks in text are kept. */
  children?: React.ReactNode;
}
export declare function ChatMessage(props: ChatMessageProps): React.ReactElement;

export interface ChangeCardProps extends Omit<NuiCommonProps, 'title'> {
  /** The name of the note the assistant changed. Default text `"Note"`. */
  title?: React.ReactNode;
  /** A kit or `ms:` icon name for the note, drawn plain at `md` (18). `'none'` draws none. Default `'calculator'`. */
  icon?: string;
  /** Colors the icon. Default `'signal'`. */
  tone?: NuiTone;
  /** The line before the change, shown struck through in `muted-foreground`. Leave it out for an added line. */
  before?: string;
  /** The line after the change, syntax-highlighted on `assistant-soft`. Leave it out for a removed line. */
  after?: string;
  /** The new line's result, right-aligned in the `result` color (e.g. `"$480.00"`). */
  result?: string;
  /** `applied` (success badge), `proposed` (the assistant's colors, a `signal` Badge, waiting for a decision), `undone` (the old line is back, the new one struck) or `none` (no badge, #4329 amendment, pending upstream). Default `'applied'`. */
  status?: 'applied' | 'proposed' | 'undone' | 'none';
  /** What the card compares (#4329 amendment, pending upstream). `sum`: one line of a note, highlighted. `words`: plain text of any length, each side under its name, nothing highlighted or struck, and `result` ignored; a side taller than six lines scrolls. A words card is about any block, so give it that block's `icon`: the default is a calculator. With neither text, `children` says what happened ("The sticky moved"). Default `'sum'`. */
  format?: 'sum' | 'words';
  /** Words form only: names the old text. Default `"Before"`. */
  beforeLabel?: string;
  /** Words form only: names the new text. Default `"After"`. */
  afterLabel?: string;
  /**
   * Words form only: said in the old text's place while `before` is missing or blank, such as "The
   * old text is on its way". That place keeps one height from then on, whatever arrives, so give
   * each change its own React `key`, and give the card a width, which is not held. When the old
   * text turns out to be empty or cannot be read, change the note to say so ("It was empty") and
   * keep it set: without a note the place goes and the card gets shorter.
   */
  beforeNote?: string;
  /** Buttons under the diff. A string `"Keep|Undo"` or an array of strings becomes small kit Buttons, the first ink and the rest outline (at most 4); a node is used as it is. */
  actions?: React.ReactNode | string[] | string;
  /** A short muted note under the diff, such as the new Total. */
  children?: React.ReactNode;
}
/** One line of a note before and after the assistant's edit, on a card padded `card-padding` (16), its parts `space-3` (12) apart. Keep and Undo stay on show. */
export declare function ChangeCard(props: ChangeCardProps): React.ReactElement;


// ---- 42-panels ----
// ---- 42-panels: SidePanel, ActivityEntry, HistoryGraph ----
// The board's one right panel and two of its views (KIT-ADDITIONS.md section 6.6). NuiCommonProps,
// NuiTone and NuiPerson are declared in 10-actions, NuiBool in 20-forms, NuiNumberish in 60-canvas
// and Platform in 00-core; the combined index.d.ts lets every group name them. NuiCommonProps
// extends NuiBaseProps (slot, className and class), so each of these components can itself fill a parent's slot (`slot`).
// Every node prop below can also be filled by a child: a `Nui.Slot` whose `name` is the prop, or
// a child carrying `slot` set to the prop. The prop given as an attribute wins.

/** The SidePanel props a child can fill (SPEC.md section 4, Slots). */
export type SidePanelSlot = 'heading' | 'actions' | 'footer';
/** The ActivityEntry props a child can fill. */
export type ActivityEntrySlot = 'text' | 'target' | 'time';

/** The right panel's four views, switched by the icon tabs at its top. */
export type NuiPanelView = 'inspector' | 'thread' | 'activity' | 'history';

/** The SidePanel part a person names and renames in place: `'title'`, the view's heading (a thread's name). */
export type SidePanelEditPart = 'title';

export interface SidePanelProps extends NuiCommonProps, NuiInlineEditProps<SidePanelEditPart> {
  /** `floating` is lifted over the board (`radius-2xl`, `shadow-lift`); `docked` is set into the window's edge beside it: full height, a 1px `border` hairline on the start edge, no radius and no shadow, still `--nui-panel-width` wide. Any other value is `floating`. Default `'floating'`. */
  variant?: 'floating' | 'docked';
  /** The view shown. A view not in `views` is the first of them. Default `'inspector'`. */
  view?: NuiPanelView;
  /** The views offered, in order: a list or `"inspector|activity|history"`. Unknown names and repeats are dropped; nothing left offers the default views. A list given is drawn as given. One view draws its name in place of the tabs. Default: Inspector, Activity and History, and Thread after Inspector once `agents` is set. */
  views?: NuiPanelView[] | string;
  /** An agent is set up (the board agent, or another agent or a model is added): the default views include Thread, drawn with `messages-square` as BoardActions' toggle is. Default `false`: no agents until one is set up, the one rule BoardActions and PromptBox follow. Read as every kit flag is; when absent or blank, the deprecated `ai` decides. */
  agents?: NuiBool;
  /** @deprecated Use `agents`, the reader-facing name of the same flag; read only when `agents` is absent or blank (spaces only count as blank), trimmed and in any case. */
  ai?: NuiBool;
  /** Called with the view a tab chose. */
  onViewChange?: (view: NuiPanelView) => void;
  /** Views whose tab shows the new-activity dot (a `tone-signal-fg` dot, an attention cue and never the selection blue, with "New activity" in the tab's description): a list or `"thread|activity"`. */
  dots?: NuiPanelView[] | string;
  /** The view's heading, at the start of the view row: the thread switcher in Thread (recipe 8.18), or a plain title ("Activity"). A string is an `h2` in `text-heading`. It takes the room the actions leave and wraps inside it (a long name, and a caption beside the switcher, run onto further lines), while the actions and the More button stay on the first line at the row's end. Also a child: `<Slot name="heading">Activity</Slot>` (text from a Slot is the `h2` too) or a child with `slot="heading"`, drawn as given. */
  heading?: React.ReactNode;
  /** The heading's text for renaming it in place, when `heading` is a node (the thread switcher): the thread's name. One line; empty or invisible text is absent. A string `heading` is its own text. */
  headingText?: string | number;
  /** Controls that wait on the reader, after the heading (Keep all and Stop in Thread). Also children with `slot="actions"`, in their order, or a `Slot` named `actions`. */
  actions?: React.ReactNode;
  /** The view's More button (ghost `icon-sm`, `ellipsis`, `aria-haspopup="menu"`), after the actions. A function is its handler; `"true"` from markup draws it alone, and a string is never run. Its menu holds what is kept out of the way (History: Compare, Replay, Undo an author's work; Activity: Pause all agents). */
  menu?: (() => void) | NuiBool;
  /** The More button's menu is open (`aria-expanded`, its open fill). */
  menuOpen?: NuiBool;
  /** The More button's name. Default `'More actions'`. */
  menuLabel?: string;
  /** The hide button (ghost `icon` 36, `panel-right-close`), with `aria-keyshortcuts="Control+\"`. */
  onHide?: () => void;
  /** The hide button's name and tooltip, shown with Ctrl \ (⌘ \ on macOS). Default `'Hide panel'`. */
  hideLabel?: string;
  /** How the shortcut reads. Default `'windows'`. */
  platform?: Platform;
  /** Width in px, from `inspector-width` (400) to `inspector-width-max` (560), set inline as `--nui-panel-width`; one outside the range clamps. Absent, or not a number, the view's own width applies: `panel-width-wide` (480) for `thread` and `activity`, `inspector-width` (400) for `inspector` and `history`. */
  width?: NuiNumberish;
  /** Draws the resize handle on the start edge. Default `true`. */
  resizable?: NuiBool;
  /** Called with the new width, 400 to 560, while the handle is dragged, or by `space-4` (16) for each Left or Right (Left widens; Home and End go to the narrowest and the widest). */
  onResize?: (width: number) => void;
  /** Pinned under the body: the reply field in Thread, the message field in Activity. Also a child with `slot="footer"`, or a `Slot` named `footer`. */
  footer?: React.ReactNode;
  /** Name of the `aside`. Default `'Board panel'`. */
  label?: string;
  /** The view's content, in the tab panel, `space-5` apart: every child that does not fill a slot (a slot name the panel does not read, such as `constructor`, stays here). */
  children?: React.ReactNode;
}
/** The board's right panel: an `aside` with `nui-lifted`, full height, padded `panel-padding` (24), a column `space-5` apart. The header row holds the view tabs (Tabs `pill`, icon-only, a `tablist` named "Panel views", each tab named and shown in a tooltip) and the hide button; the view row (only with `heading`, `actions` or `menu`) is one row `space-2` apart, at least `control-sm` high, where the heading wraps in the room the actions leave (beside a heading the two share it evenly, each keeping its whole width while the other fits) and the actions and the More button stay on the first line; the body is the `tabpanel` (a `region` named by its view when only one view is offered, since there are no tabs), scrolling on its own; the footer stays under it. The resize handle is a `separator` (`aria-valuemin` 400, `aria-valuemax` 560, `aria-valuenow`, "Resize panel"), a 24 strip centered on the start edge that draws a `stroke-emphasis` line in `ring` (the selection blue, as every focus sign is) on hover and focus. The thread and activity views open at `panel-width-wide` (480). The heading is renamed in place: `editing` true or `'title'` draws it as an InlineText field (one line that wraps, Enter commits, Escape cancels) in an `h2` of the heading's type, holding `headingText` or the string heading, and `onCommit('title', value)` or `onCancel('title')` report the end; with `onEditRequest`, a double click, F2 or Enter on a string heading (F2 or a double click on a node heading, whose Enter is its own) calls `onEditRequest('title')`. Every part holds its layout when each child sits in a `display: contents` wrapper. */
export declare function SidePanel(props: SidePanelProps): React.ReactElement;

export interface ActivityEntryProps extends NuiCommonProps {
  /** What happened. `day` is a divider ("Today"). Default `'change'`. */
  kind?: 'change' | 'burst' | 'lock' | 'unlock' | 'join' | 'leave' | 'message' | 'system' | 'day';
  /** Who did it: an Avatar 24 at the start (32 for a message) and the name in `text-label` at the start of the sentence. Not drawn for `system` or `day`. */
  author?: NuiPerson;
  /** What happened, after the name ("added 12 notes to"); a message's text (its breaks kept, at most 20,000 characters); a divider's label. Children are used when it is absent (a string, or parts); an empty string counts as absent. Also a child: a `Slot` named `text`, or a child with `slot="text"`. Mentions are found in string text only; a day label in parts is named by its words. */
  text?: React.ReactNode;
  /** Where, after the text, in `text-label` ("Week one"). Also a `Slot` named `target`, or a child with `slot="target"`. */
  target?: React.ReactNode;
  /** When, at the end, `text-caption` `muted-foreground`, tabular ("14:32"): at most 128 wide, cut with an ellipsis past that, the whole time as its `title`. Also a `Slot` named `time`, or a child with `slot="time"`. */
  time?: React.ReactNode;
  /** In a message, the people whose "@Name" is drawn in `text-label` in their tone's `-fg`: a list or a `|` string of NuiPersons ("Sam:signal"). At most 50 are read; the longest name matches first. */
  mentions?: NuiPerson[] | string;
  /** A system entry's icon and color: `info` in `muted-foreground`, `triangle-alert` in `warning`, `circle-alert` in `danger`. Default `'neutral'`. */
  tone?: 'neutral' | 'warning' | 'danger';
  /** Go there: the entry becomes one full-width `button`, named by its sentence and time, with an `accent` hover. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The entry shown on the board: the `selection-soft` fill and a `selection` marker at its start (the cue that is not a color), and `aria-current="true"` on a clickable entry. */
  selected?: NuiBool;
  children?: React.ReactNode;
}
/** One entry of the Activity log, which reads like a chat room. An event is a row at least `control-lg` (40) high, padded `space-2` by `row-padding-x`, on a `[24] [1fr] [auto]` grid `leading-gap` apart; `lock` and `unlock` start with an `xs` lock, and `join` and `leave` are muted. A message is an Avatar 32 beside the name, the time and the text, padded `space-3` block. A day is its label centered between two hairlines. The log around it is a List with `live`. */
export declare function ActivityEntry(props: ActivityEntryProps): React.ReactElement;

/** One point of a board's history, or a label row. Every field is read own-property only. */
export interface NuiHistoryPoint {
  /** Reported to the handlers. Default `point-1`, `point-2`, and so on, by position. */
  id?: string;
  /** A `label` row is a heading ("Yesterday", "Daily checkpoints"). Default `'change'`. */
  kind?: 'change' | 'checkpoint' | 'branch' | 'merge' | 'restore' | 'label';
  /** The lane, 0 (the main line) to 5: rounded and clamped, so -1 is 0 and 99 is 5; anything not a number is 0. Default `0`. */
  lane?: NuiNumberish;
  /** For `branch` the lane it split from; for `merge` the lane that joins here. Clamped as `lane`. */
  from?: NuiNumberish;
  /** Who made it. A lane takes its first point's author's tone. Not drawn for a checkpoint or a label. */
  author?: NuiPerson;
  /** What changed ("moved 40 blocks"), a checkpoint's name, or a label, at most 300 characters. A change's text and a checkpoint's name wrap onto further lines instead of being cut, and the row grows; the dot, the lane and the avatar stay on the first line. A label is one line. */
  text?: string;
  /** When ("14:32", "4 Oct"), at most 40 characters; drawn at most 128 wide, the whole time as its `title`. */
  time?: string;
  /** The point the board shows (viewing the past): the `selection-soft` fill, kept on hover and under the keys, a `selection` marker at the row's start, and `aria-selected` outside compare mode. */
  selected?: NuiBool;
  /** In compare mode: an `outline` Badge "A" or "B" before the time, and `aria-selected`. */
  compare?: 'a' | 'b';
}

export interface HistoryGraphProps extends NuiCommonProps {
  /** Newest first: a list or a JSON string. At most 500 drawn; a last line counts the rest ("1,500 earlier points are not drawn", or "More than 99,500 earlier points are not drawn" past the 100,000 entries read). */
  points?: NuiHistoryPoint[] | string;
  /** Compare mode: `aria-multiselectable`, and Space reports `onCompare`. */
  compare?: NuiBool;
  /** The listbox's name. Default `'Board history'`. */
  label?: string;
  /** A click or Enter: show the board as it was then. */
  onSelect?: (id: string) => void;
  /** Space in compare mode: mark the point A or B. */
  onCompare?: (id: string) => void;
  /** A right-click (at the pointer), Shift F10 or the menu key (at the row's lower start), on a point with an author: the app opens "Undo their changes since…". */
  onAuthorMenu?: (detail: { id: string; author: string; x: number; y: number }) => void;
}
/** The History panel's graph, drawn like a git client's: a `listbox` of roomy rows, newest first, one Tab stop (Up, Down, Home and End move; `aria-activedescendant` names the point). A change row is 64 high (`control-xl` + `space-4`): an Avatar 32, the author and the time, then what changed in `text-small`. A checkpoint is `control-lg` (40), its name and time on one muted line; a label is `control-sm` (32), `role="presentation"`. One SVG gutter, `aria-hidden`, `space-2` plus `space-4` a lane wide, draws each lane as a `stroke-emphasis` line in its first author's `tone-<t>-fg`, each point a `space-2` dot (a checkpoint's hollow), a branch curving out of its parent lane and a merge curving into its dot. Each point is an `option` named "Research agent, moved 40 blocks, 14:32". */
export declare function HistoryGraph(props: HistoryGraphProps): React.ReactElement;
/** One row's place in a HistoryGraph, in px from the list's top. */
export interface NuiHistoryRow {
  /** The row's top. */
  y: number;
  /** The row's height: its kind's height, or the height measured after layout when the row grew. */
  height: number;
  /** Its kind's height: 64 for a change, 40 for a checkpoint, 32 for a label. */
  base: number;
  /** The dot's center, half the kind's height down (on the row's first line however tall it grows); `null` for a label. */
  dot: number | null;
}
export declare namespace HistoryGraph {
  /** The rows' places for a list of points, as the graph lays them out, given the heights measured after layout (a height under the kind's, past 100,000, not a finite number, or a list of another length keeps the defaults). */
  function layout(points: NuiHistoryPoint[] | string, heights?: number[] | null): { rows: NuiHistoryRow[]; height: number };
}


// ---- 45-pages ----
// ---- 45-pages: LauncherWindow, LaunchScreen, OnboardingStep, VaultRow, ModelRow, ModelForm, AgentRow ----
// The windows and pages outside the board (KIT-ADDITIONS.md section 6.7). NuiCommonProps, NuiTone,
// NuiAction and NuiPerson are declared in 10-actions, NuiBool in 20-forms, NuiReveal in
// 30-surfaces, NuiNumberish in 60-canvas, Platform in 00-core and TitleBarProps in 40-shell; the combined index.d.ts lets every
// group name them.
//
// Slots (SPEC.md section 4): every node prop here (LauncherWindow's `aside`; OnboardingStep's
// `title`, `description` and `media`) can also be filled by a child, a `Nui.Slot` with `name` set
// to the prop or any child carrying `slot="<prop>"`. The explicit prop wins. Every component takes
// `slot` through NuiCommonProps, so it can fill a parent's slot in turn.

export interface LauncherWindowProps extends NuiCommonProps {
  /** A column on the ground at the start, `sidebar-width` (280) wide, scrolling on its own with `space-3` at its top: the recent vaults (a SidebarGroup holding a List of VaultRow). Without it the main panel takes the width (onboarding). Also filled by a child `<Slot name="aside">` or a child with `slot="aside"`; the prop wins. */
  aside?: React.ReactNode;
  /** The aside's accessible name, at most 120 characters. Default `'Recent vaults'`. */
  asideLabel?: string;
  /** The launcher's actions (a Logo and a List of ListRow, laid out in a centered column at most `dialog-width-md` wide, `region-gap` apart), or an OnboardingStep, which fills the main panel: given directly, in a Fragment, inside the canvas's `display: contents` wrapper, or drawn by the app's own component. A child that fills the `aside` slot is taken out first. */
  children?: React.ReactNode;
  /** Passed to the title bar. Default `'windows'`. */
  platform?: Platform;
  /** The window is not in front: passed to the title bar. Default `false`. */
  inactive?: NuiBool;
  /** Passed to the title bar: `web` draws the caption buttons, `system` reserves room for the host's, `none` draws neither. Default `'web'`. */
  captions?: 'web' | 'system' | 'none';
  /** `false` draws it at `launcher-width` by `launcher-height` (880 by 600, mockups); `true` fills its container. Default `false`. */
  fill?: NuiBool;
  /** The title bar's reports (`minimize`, `close`, `begin-move` and the rest). Maximize is drawn disabled and reports nothing, because the launcher is a fixed size. */
  onAction?: TitleBarProps['onAction'];
}
/** The vault launcher window, which also runs onboarding: TitleBar's minimal bar (the mark and the caption buttons, maximize disabled), then the aside on the ground and the lifted main panel, padded `page-padding` (40). The aside is an `aside` named by `asideLabel`; the main panel is the `main`. */
export declare function LauncherWindow(props: LauncherWindowProps): React.ReactElement;

export interface LaunchScreenProps extends NuiCommonProps {
  /** The slow-launch line ("Opening My vault"), one line of at most 300 characters, `space-5` under the mark. Nothing under the mark without it. */
  status?: string;
  /** Passed to the title bar. Default `'windows'`. */
  platform?: Platform;
  /** The window is not in front: passed to the title bar. Default `false`. */
  inactive?: NuiBool;
  /** Passed to the title bar. Default `'web'`. */
  captions?: 'web' | 'system' | 'none';
  /** `true` fills its container; `false` draws it at `launcher-width` by `launcher-height` for a mockup. Default `true`. */
  fill?: NuiBool;
  /** The title bar's reports: the caption buttons stay live while the app loads (interpretation 5). */
  onAction?: TitleBarProps['onAction'];
}
/** S-LAUNCH: the ground, the caption buttons, and the Clover mark at 64 (`space-16`) centered, with a quiet status line under it after 1.5 s. The Logo is `role="img"` named "Notorious"; the status is a `role="status"` region that is always there, so the line is announced when it arrives, and the mark never moves when it does. */
export declare function LaunchScreen(props: LaunchScreenProps): React.ReactElement;

export interface OnboardingStepProps extends Omit<NuiCommonProps, 'title'> {
  /** The step, 1-based, from 1 to `steps`. Default `1`. */
  step?: NuiNumberish;
  /** How many steps, 2 to 10. Default `4`. */
  steps?: NuiNumberish;
  /** The step's question, `text-title-lg` in an `h1` ("Create your vault"). Also filled by a child `<Slot name="title">` or a child with `slot="title"`; the prop wins. */
  title?: React.ReactNode;
  /** One paragraph under the title, `text-body` `muted-foreground`, `space-2` under it, in a `div` so a slotted part can sit in it. Also filled by a child `<Slot name="description">` or a child with `slot="description"`; the prop wins. */
  description?: React.ReactNode;
  /** Above the title, `space-6` over it: the Logo lockup on the welcome step. Also filled by a child `<Slot name="media">` or a child with `slot="media"`; the prop wins. */
  media?: React.ReactNode;
  /** The step's fields, `field-gap` (20) apart, `space-8` under the description: every child that does not fill the `title`, `description` or `media` slot. */
  children?: React.ReactNode;
  /** `default` (ink): "Get started", "Create vault", "Continue", "Finish". A string is its label; an object may set `disabled` (until the fields are valid), `loading`, `value` and `onClick`. */
  primary?: NuiAction;
  /** `outline`: "Open an existing vault", "Skip", "Skip for now". */
  secondary?: NuiAction;
  /** Draws Back (ghost, `arrow-left`) at the footer's start. Default: from step 2 on. */
  back?: NuiBool;
  /** Default `'Back'`. */
  backLabel?: string;
  /** Back was pressed. */
  onBack?: () => void;
  /** The primary or the secondary was pressed, with its value (its label unless it sets one). */
  onAction?: (value: string) => void;
}
/** One onboarding step, filling the launcher's main panel: StepDots, the media, the title, the description and the fields scroll in a centered column of `dialog-width-md` (560); the footer, `space-6` under them, stays at the bottom with Back at the start and the primary then the secondary at the end, `space-3` apart. Focus starts on the first field Tab would reach (of a radio group, its chosen option), or the primary. */
export declare function OnboardingStep(props: OnboardingStepProps): React.ReactElement;

/** The five states of a recent vault. */
export type NuiVaultStatus = 'normal' | 'missing' | 'open-elsewhere' | 'newer' | 'damaged';

/** The VaultRow, ModelRow and AgentRow part a person renames in place: `'title'`, the row's name. */
export type VaultRowEditPart = 'title';
export type ModelRowEditPart = 'title';
export type AgentRowEditPart = 'title';

export interface VaultRowProps extends NuiCommonProps, NuiInlineEditProps<VaultRowEditPart> {
  /** The vault's name ("My vault"), one line of at most 500 characters. */
  name?: string;
  /** The vault folder's full path, shortened from the middle so the folder's own name stays in view. */
  path?: string;
  /** When it was last opened ("2 hours ago"), at the row's end. */
  lastOpened?: string;
  /** `missing`: "Can't find this folder" (dimmed; Locate, Remove from list). `open-elsewhere`: "Open in another window". `newer`: "Needs a newer Notorious" (Update). `damaged`: "This folder's vault file is damaged" (Show in File Explorer). Any other value is `normal`. Default `'normal'`. */
  status?: NuiVaultStatus;
  /** The vault this window has open: the `selection-soft` fill and a `selection` marker at the row's start (the cue that is not a color), and `aria-current="true"`. */
  selected?: NuiBool;
  /** The row's menu is showing: the More button stays on show with `aria-expanded="true"`. The app draws the Menu (Open in new window, Show in File Explorer, Rename, Remove from list). */
  menuOpen?: NuiBool;
  /** Renamed in place (SPEC.md section 6, Inline editing): `true`, `'true'` or `'title'` draws the name as an InlineText field in the title's own box, its text selected, so the row does not move; Enter or leaving the field commits, Escape cancels, and an Enter during an input method's composition does neither. A vault with no name starts from an empty field, so Enter cannot save "Untitled vault" as its name. Any other part, `'false'`, a prototype word or an object edits nothing. */
  editing?: NuiBool | VaultRowEditPart;
  /** Called with `'title'` and the new name (trimmed, at most 500 characters, direction overrides removed) when renaming ends with Enter or a press elsewhere. Called even when the name did not change; the host compares. Wins over `onRename` when both are given. */
  onCommit?: (part: VaultRowEditPart, value: string) => void;
  /** Called with `'title'` on Escape, or when the name is left empty. Wins over `onRename` when both are given. */
  onCancel?: (part: VaultRowEditPart) => void;
  /** Called with `'title'` on a double click, F2 or Enter on the name (F2 on a row that opens, whose Enter opens it). The host decides, and sets `editing`. */
  onEditRequest?: (part: VaultRowEditPart) => void;
  /** Choosing the row: open the vault, or bring its window forward. Not called for `missing`, `newer` or `damaged`, whose rows are not buttons. */
  onOpen?: () => void;
  /** `'menu'`, `'locate'`, `'remove'`, `'update'` or `'show-in-explorer'`. */
  onAction?: (value: string) => void;
  /** The rename API kept from drop 2: Enter or a press elsewhere, with the trimmed name. `onCommit` wins when both are given. */
  onRename?: (name: string) => void;
  /** The rename API kept from drop 2: Escape, or an empty name. `onCancel` wins when both are given. */
  onRenameCancel?: () => void;
  /** `ground` in the launcher's aside (hover `accent-on-ground`); `panel` elsewhere (hover `accent`). Default `'ground'`. */
  surface?: 'ground' | 'panel';
  /** `hover` hides the More button until the row is hovered, focused within or selected, or its menu is open (the review's reveal rule); a state's actions stay on show either way. `always` shows it. Default `'hover'`. */
  reveal?: NuiReveal;
}
/** A recent vault: a ListRow with the name, the path, the last-opened time and the More button (revealed on hover), and per state a status line and its actions, which stay on show. The More button is "More actions for My vault". */
export declare function VaultRow(props: VaultRowProps): React.ReactElement;

/** A model test's state. */
export type NuiModelTest = 'idle' | 'testing' | 'ok' | 'failed';

export interface ModelRowProps extends NuiCommonProps, NuiInlineEditProps<ModelRowEditPart> {
  /** The model's name as its provider lists it (the app's data). */
  title?: string;
  /** The provider the person chose ("OpenRouter", "A model on this computer"), drawn as text. */
  provider?: string;
  /** The key's first characters. Longer is cut to its first 6. */
  keyStart?: string;
  /** The key's last characters. Longer is cut to its last 4, so a whole key passed by mistake is never drawn. */
  keyEnd?: string;
  /** For a model reached by an address: the address, shown in place of a key, without any user name, password (with or without a scheme), query or fragment it carries. */
  address?: string;
  /** The default model: a Badge "Default", always on show. */
  isDefault?: NuiBool;
  /** `testing` draws Test loading (on show while it runs); `ok` the status "Works"; `failed` the message. Default `'idle'`. */
  test?: NuiModelTest;
  /** Why the test failed, in one sentence, naming the provider ("OpenRouter didn't accept the key"). Default "The test didn't pass". */
  testMessage?: string;
  /** The row's menu is showing. */
  menuOpen?: NuiBool;
  /** `'test'`, or `'menu'` (the app draws its Menu: Make default, Rename, Remove). */
  onAction?: (value: 'test' | 'menu') => void;
  /** Renamed in place (SPEC.md section 6, Inline editing): `true`, `'true'` or `'title'` draws the name as an InlineText field in the title's own box, its text selected, so the row does not move; Enter or leaving the field commits, Escape cancels, and an Enter during an input method's composition does neither. A model with no name starts from an empty field, so Enter cannot save "Untitled model" as its name. Any other part, `'false'`, a prototype word or an object edits nothing. */
  editing?: NuiBool | ModelRowEditPart;
  /** Called with `'title'` and the new name (trimmed, at most 500 characters, direction overrides removed) when renaming ends with Enter or a press elsewhere. Called even when the name did not change; the host compares. */
  onCommit?: (part: ModelRowEditPart, value: string) => void;
  /** Called with `'title'` on Escape, or when the name is left empty. */
  onCancel?: (part: ModelRowEditPart) => void;
  /** Called with `'title'` on a double click, F2 or Enter on the name (F2 on a row that opens, whose Enter opens it). The host decides, and sets `editing`. */
  onEditRequest?: (part: ModelRowEditPart) => void;
  /** `hover` hides Test and the More button until the row is hovered or focused within, or its menu is open (the review's reveal rule); Test stays on show while it runs. `always` shows them. Default `'hover'`. */
  reveal?: NuiReveal;
}
/** A model the person added: the `key` icon (`plug` with an address), the name, the provider and the masked key in `text-mono-small` ("sk-or-… 4f2c", read as "key ending 4f2c") or the address, then a Badge "Default", Test (`sm` `outline`) and the More button. Test and More follow the reveal rule; the Badge and the status line stay on show, and the status is announced through a `role="status"` region. */
export declare function ModelRow(props: ModelRowProps): React.ReactElement;

export interface ModelFormProps extends NuiCommonProps {
  /** The chosen provider's name, shown in its Select (the app's data). Empty shows "Choose a provider". */
  provider?: string;
  /** Opens the app's provider Menu (its list starts with OpenRouter; the kit holds no list). */
  onProviderClick?: () => void;
  /** The provider Select's id, so a menu in a mockup anchors to it. Default `<id>-provider` when the form has an `id`. Read by the part id rule (SPEC.md section 7, Part ids): an id with a space, markup or an invisible character gives none. */
  providerId?: string;
  /** Draws the provider Select open (its `ring` edge and `chevron-up`), with `providerOptions` as its list. Default `false`. */
  providerOpen?: boolean | 'true' | 'false';
  /** The list the open provider Select draws, as Select's `options` (the app's data; the kit holds no list). Read only while `providerOpen`. */
  providerOptions?: SelectProps['options'];
  /** Called with an option's value when one is chosen from the open list. */
  onProviderChange?: (value: string) => void;
  /** `key`: a password field "Key"; `address`: a URL field "Address", for a model on this computer or any compatible service. Default `'key'`. */
  field?: 'key' | 'address';
  /** The chosen model, shown in its Select. Empty shows "Choose a model". */
  model?: string;
  /** Opens the app's searchable model list. */
  onModelClick?: () => void;
  /** The model Select's id. Default `<id>-model` when the form has an `id`, read as `providerId` is. */
  modelId?: string;
  /** As ModelRow's. Default `'idle'`. */
  test?: NuiModelTest;
  /** Why the test failed. Default "The test didn't pass". */
  testMessage?: string;
  /** An error on the key or address field ("OpenRouter didn't accept this key"). */
  error?: string;
  /** Test, with the typed key or address (trimmed). */
  onTest?: (value: string) => void;
  /** The submit button, or Enter in a field, with the typed key or address (trimmed). */
  onSubmit?: (value: string) => void;
  /** Without it no Cancel is drawn (onboarding). */
  onCancel?: () => void;
  /** Default `'Add model'`. */
  submitLabel?: string;
}
/** "Add a model": a `form`, a column `field-gap` apart: Provider (a Select), Key (a password Input, mono, `autoComplete="off"`, never echoed) or Address (a URL Input), Model (a Select), then Test and its `role="status"` line, and the submit button and Cancel at the end. Enter submits. */
export declare function ModelForm(props: ModelFormProps): React.ReactElement;

export interface AgentRowProps extends NuiCommonProps, NuiInlineEditProps<AgentRowEditPart> {
  /** The name the agent reported ("Research agent"), drawn as text with bidi controls removed. */
  name?: string;
  /** What it may reach: "This board", "This project", "The whole vault" or "Read only". Any other value is `project`. Default `'project'`. */
  scope?: 'board' | 'project' | 'vault' | 'read';
  /** The board or project named with the scope ("Japan trip 2027"). */
  scopeTarget?: string;
  /** "Active now", "Yesterday". */
  lastActive?: string;
  /** Working now: WorkingIcon `sm` and "Working now" in place of `lastActive`. */
  active?: NuiBool;
  /** The agent's tone, for its Avatar. Default `'neutral'`. */
  tone?: NuiTone;
  /** `'change-scope'` or `'revoke'`. */
  onAction?: (value: string) => void;
  /** Renamed in place (SPEC.md section 6, Inline editing): `true`, `'true'` or `'title'` draws the name as an InlineText field in the title's own box, its text selected, so the row does not move; Enter or leaving the field commits, Escape cancels, and an Enter during an input method's composition does neither. The name the person keeps for the agent; an agent with no name starts from an empty field, so Enter cannot save "Unnamed agent" as its name. Any other part, `'false'`, a prototype word or an object edits nothing. */
  editing?: NuiBool | AgentRowEditPart;
  /** Called with `'title'` and the new name (trimmed, at most 500 characters, direction overrides removed) when renaming ends with Enter or a press elsewhere. Called even when the name did not change; the host compares. */
  onCommit?: (part: AgentRowEditPart, value: string) => void;
  /** Called with `'title'` on Escape, or when the name is left empty. */
  onCancel?: (part: AgentRowEditPart) => void;
  /** Called with `'title'` on a double click, F2 or Enter on the name (F2 on a row that opens, whose Enter opens it). The host decides, and sets `editing`. */
  onEditRequest?: (part: AgentRowEditPart) => void;
  /** `hover` hides Change scope and Revoke until the row is hovered or focused within (the review's reveal rule). `always` shows them. Default `'hover'`. */
  reveal?: NuiReveal;
}
/** A remembered agent: an Avatar 32 with the `bot` icon in its tone, the name, the scope and when it was last active, joined by " · "; Change scope (`outline`) and Revoke (`ghost`), revealed on hover and named with the agent ("Change scope for Research agent", "Revoke Research agent"). */
export declare function AgentRow(props: AgentRowProps): React.ReactElement;


// ---- 50-notes ----
// ---- 50-notes: Note, NoteLine, NoteText, NoteHeading, TableBlock, Sticky, ImageCard, LinkCard, VideoCard, Frame, MindMap, Shape, Ink, TextBlock ----
// NuiTone, NuiCommonProps and NuiPerson are declared in 10-actions; NuiBool (a boolean or the
// strings "true" / "false", as static canvas markup passes it) and NuiInlineEditProps (the inline
// editing contract, SPEC.md section 6) in 20-forms.
//
// Slots (SPEC.md section 4): every node prop here can also be filled by a child, a `Nui.Slot`
// with `name="<prop>"` or any element carrying `slot="<prop>"`, so a canvas writes it as markup.
// The prop wins over a slot. Note: title, actions, badge, total, totalLabel, editor. NoteLine:
// result. TableBlock: title, actions, badge, footer. ImageCard: title, caption, source. LinkCard:
// title, description. VideoCard: title, source. Frame: title. A title slotted as an element
// still gives its words to the names that must be text (the play button, an image's alt, a
// peek's name, a link's favicon letter).

/** A person or agent holding a lock: a NuiPerson (`"Research agent:violet"`, `{ name, tone, icon }`), with the time the lock ends. A JSON string of the object (up to 10,000 characters) is read too, as static markup passes it. */
export type NuiLockHolder = NuiPerson | { name?: string; tone?: NuiTone; icon?: string; src?: string; until?: string };
/** Someone else editing: a NuiPerson, with an optional `message` that replaces the name in the pill ("Sam is moving this"). A JSON string of the object is read too. */
export type NuiEditor = NuiPerson | { name?: string; tone?: NuiTone; icon?: string; src?: string; message?: string };

/**
 * The common item states (KIT-ADDITIONS.md section 7.5), on every canvas item: Note, TableBlock,
 * Sticky, ImageCard, LinkCard, VideoCard, Frame and MindMap. Each state also sets a data
 * attribute on the root (`data-locked`, `data-editing-by`, `data-diff`, `data-matched`,
 * `data-connect`) and a sentence in a visually hidden description the item names with
 * `aria-describedby`, so color is never the only sign. Precedence: `selected` wins the edge;
 * a find match wins the outline over a comparison; the lock always shows; the connector handles
 * draw above everything. The board agent (named `"Board agent"`, or with the `assistant` icon) is drawn
 * in the `assistant` color, everyone else in `tone-<tone>-fg`. A name loses its direction
 * overrides and is capped (80 characters; a message 120), and a name of only invisible
 * characters draws nothing. Prototype words are read as plain names, never as keys.
 */
export interface NuiItemStates {
  /** Locked by someone: a `chip-sm` (24) circle centered on the top-end corner in the holder's color, lifted off the edge by a `focus-ring-gap` (2) ring of `card`, holding `lock` at `xs`. It is an image named "Locked by Research agent until 14:32", with the same words as its `title`. It covers the top-end resize handle, as a locked item cannot be resized. */
  lockedBy?: NuiLockHolder;
  /** Someone else editing: the item's edge in their color with a second pixel inside it (only when the item is not selected: the selection wins the edge), and AgentCursor's name pill (`chip-sm` high, `text-caption`, `card` words) `space-1` above the top-start corner. On a Frame the pill sits in the title band, after the title. */
  editingBy?: NuiEditor;
  /** A comparison: a `stroke-emphasis` outline `focus-ring-gap` outside the edge, solid `success` for `'added'`, dashed `info` for `'moved'`, dashed `danger` for `'removed'` (whose content is drawn at 40%), and a Badge `sm` naming it ("Added", "Moved", "Removed") beside the pill. Exact words only: `'ADDED'` or `' moved '` draw nothing, as does `'none'` (the default). */
  diff?: 'none' | 'added' | 'moved' | 'removed';
  /** A find match: a solid `warning` outline (it wins over a comparison's). `'current'` (the match shown) adds a `focus-halo-width` (3) halo in `warning-soft`; a folded card that holds a match fills its header with `warning-soft`. `true` or `'true'` is `'match'`. */
  matched?: boolean | 'true' | 'false' | 'none' | 'match' | 'current';
  /** The Connector tool's handles: four `space-3` (12) circles on the edges' midpoints, `card` with a `stroke-emphasis` `selection` edge, each with a `hit-target-min` target, hidden from assistive technology (the tool is a pointer gesture; the keyboard path is a command). A side name marks that side as under the pointer: filled `ring` and `space-4` (16). `true` or `'true'` draws the four with none marked. */
  connectHandles?: boolean | 'true' | 'false' | 'top' | 'end' | 'bottom' | 'start';
}

/**
 * Selection (SPEC.md section 6, Selection; decision 4g), drawn the same way on every canvas item:
 * Note, TableBlock, Sticky, ImageCard, LinkCard, VideoCard, Frame, MindMap, Shape, Ink and
 * TextBlock. Blue, never the signal orange, so a selection never reads as an error. An item being
 * edited (any part, see `editing`) draws the editing frame instead: the same edge and halo, and no
 * handles, dots or rotate glyph, whatever these props say.
 */
export interface NuiItemSelection {
  /** Selected: the item's edge in `selection` with a 1px `selection` shadow and the 4 (`selection-halo-width`) `selection-halo` outside it (a Frame draws it on its region, and puts its title band on `selection-soft`; an item with no card draws a 1px `selection` edge just outside its box), plus the corner handles. In forced colors, a 2px `Highlight` outline outside the edge and `Highlight` handles. Sets `data-selected="true"`. */
  selected?: NuiBool;
  /** Draws the four corner handles: 10 (`space-2-5`) circles in `selection-handle` (white in light) with a 1px neutral `handle-stroke` edge, centered on the corners, hidden from assistive technology. Defaults to `selected`; never drawn while the item is edited. */
  handles?: NuiBool;
  /** With `selected`: four 6 (`space-1-5`) `selection` dots, `space-5` (20) outside the middle of each edge, where a connector starts when dragged. Default `false`. */
  connectDots?: NuiBool;
  /** With `selected`: the rotate glyph (`rotate-ccw` at `xs` in a 20 `selection-handle` circle with a 1px `handle-stroke` edge), `space-2` off the bottom-start corner. Default `false`. */
  rotatable?: NuiBool;
}

/** One meta chip under a note: an object, or a string `"icon:label"` such as `"link:2"`. */
export type NuiNoteMeta = string | { icon?: string; label?: React.ReactNode };

export interface NoteProps extends Omit<NuiCommonProps, 'title'>, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'title' | 'content'> {
  /** Root element id. It also names the item's title and body (`<id>-title`, `<id>-body`), so items rendered to markup one call at a time never reuse one another's ids; without one (or with one holding a space), React's id is used. */
  id?: string;
  /** The note's name, in `text-heading` (16/24), one line on the 32 header row (it truncates with an ellipsis). An empty title draws "Untitled note" in `subtle-foreground`. Also a slot. */
  title?: React.ReactNode;
  /** The app's own header actions (ghost `icon-sm` Buttons such as Run or Pin), on the header's right before More, `space-1` (4) apart and shown at rest, folded or open. Usually filled by a slot: `<x-import component-from-global-scope="Nui.Button" slot="actions" …>`. Nothing that draws nothing (empty, spaces, zero-width characters) adds a part. */
  actions?: React.ReactNode;
  /** The header's icon: a kit icon name (ICONS.md) or a registered `ms:` name, drawn as a plain Icon at `md` (18, no chip), centered in the 32 header row, `leading-gap` (12) before the title. It sits on the 16 text edge at rest and 36 from the card's edge when the fold toggle shows. Default `'calculator'` (`'notepad-text'` for a text note); an empty or blank value is the default too. `false`, `'none'` or `'false'` draws no icon and no gap: the title takes the icon's place. A name Icon does not know (`'constructor'`, `'__proto__'`) draws Icon's dashed placeholder. */
  icon?: string | false;
  /** Colors the icon: `tone-<tone>-fg`, or `muted-foreground` for `'neutral'`. Default `'signal'` (`'neutral'` for a text note). */
  tone?: NuiTone;
  /** Width in px (160 to 1600). Default `note-width` (320). */
  width?: number | string;
  /** The result of the note's `Total:` line, shown on the 40 Total strip (8 + 24 + 8, on `muted`) and, when folded, on the header's right. Ignored by text notes. No Total strip without it. */
  total?: React.ReactNode;
  /** The Total strip's label, also shown before the folded value. Default `'Total'`; a label that draws nothing (empty, spaces, zero-width characters) reads `'Total'` too, so the value is never unnamed. */
  totalLabel?: React.ReactNode;
  /** Meta chips (24 high, glyph `xs`) in a 40 row under the Total: a list of `{ icon, label }` or `"icon:label"` strings, or a pipe-separated string `"list:9 lines|link:2"`. A string splits on `|` only, never on a comma, so `"coins:1,512"` stays one chip. At most 12. */
  meta?: NuiNoteMeta[] | string;
  /** Tags after the title as small `#tag` text in `muted-foreground`: a list of strings or `{ label }` objects, or `"japan|rail"`. The `#` is the component's: `"japan"`, `"#japan"` and `"##japan"` all draw `#japan`, and a tag of marks alone (`"#"`) is dropped. At most 8. Each tag is shown whole or hidden whole: those that fit stay. */
  tags?: Array<string | { label?: string }> | string;
  /** A line under the title, such as "Edited by Board agent". A string becomes a Badge `sm` (20): the board agent's badge (tone `assistant`, the `assistant` icon at `xs`) when it holds the word "Board agent" (whole, in capitals, read without invisible characters), neutral otherwise; a node is used as given. A string naming the old model as a whole word still draws the assistant's badge (deprecated); "Edited by Claudia" is neutral. The header grows from 56 to 80. Hidden when folded.
   *
   * An object (or its JSON string) names an author: `{ author, text? }`. The text defaults to "Edited by <name>"; the badge takes the author's tone (`green` is `success`, `blue` `info`, `amber` `warning`, `red` `danger`; `signal`, `violet`, `pink` and `neutral` are themselves) and icon, and the board agent's is the assistant's. An author of only invisible characters draws nothing; broken JSON is drawn as its text. */
  badge?: React.ReactNode | { author?: NuiPerson; text?: string };
  /** Folded only: a read-only panel `space-1` under the header, the card's width, `shadow-float`, scrolling past `popover-max-height` (384). It shows the lines and the Total, and ends with "Only you can see this peek". A non-modal dialog named "Peek: <title>" (`aria-readonly`), from the title's words whether it is a string or slotted as an element, id `<id>-peek`. The app opens it on hover or on a key; the kit draws it while the prop is set. Ignored on an open note. */
  peek?: NuiBool;
  /** Folded only: an 8 (`space-2`) dot in `signal` (an attention cue, never the selection blue) before the folded answer, an image named "Changed since you looked". Ignored on an open note. */
  activity?: NuiBool;
  /** Being edited in place (SPEC.md section 6, Inline editing): `'title'` makes the title an InlineText field in its place (Enter commits, Escape cancels); `'content'`, `true` or `'true'` edits the content: `editor` in place of the lines when one is given, else one multiline InlineText field (bare, the note's 16 sides, Ctrl Enter or Cmd Enter commits) holding the lines as the person wrote them, a heading as `# Travel` and a Solve line as its expression without the engine's result. Either draws the editing frame: the selection edge and halo, no handles, `data-editing="true"` and `data-editing-part`. Any other value edits nothing. */
  editing?: 'title' | 'content' | NuiBool;
  /** Called with the part (`'title'` or `'content'`) and the committed text: the title trimmed (at most 500 characters), the content with its line breaks (at most 20,000). Called even when nothing changed. The editor slot reports through the app's own editor, not here. */
  onCommit?: (part: 'title' | 'content', value: string) => void;
  /** Called with the part on Escape, and when the title is left empty. */
  onCancel?: (part: 'title' | 'content') => void;
  /** Called with `'title'` on a double click, F2 or Enter on the title (the title is then a Tab stop), and with `'content'` on a double click on the lines. The host sets `editing`. */
  onEditRequest?: (part: 'title' | 'content') => void;
  /** The app's editor (CodeMirror 6), drawn in place of the lines while `editing`. The slot sets the note's rhythm as custom properties (`--nui-note-font`, `--nui-note-line` 24, `--nui-note-result-width` 50%, `--nui-note-gutter` 16) and styles CodeMirror's own classes inside it only (`cm-line`, `cm-activeLine` on `accent`, the selection on `selection-soft`, a 2px caret, autocomplete as Menu `sm`). It is 200 lines high at most, then scrolls. A string is drawn as text, never as markup. */
  editor?: React.ReactNode;
  /** `solve` shows lines with results and a Total, every row 24; `text` is a prose note (no Total, each paragraph a 32 row: 4 + 24 + 4). Default `'solve'`. */
  variant?: 'solve' | 'text';
  /** Whether the note can fold to its header. Shows the chevron toggle 8 in from the card's left edge (on hover, focus or selection, and always when folded): drawn 24 with a 32 target, labeled "Collapse note" or "Expand note". Default `true`. */
  collapsible?: NuiBool;
  /** Folded: only the header is drawn, with the Total (or `summary`) on its right. Without `onToggle` this is the starting state and the toggle works on its own. */
  collapsed?: NuiBool;
  /** The folded header's right side when there is no Total, e.g. "6 lines". Defaults to a count of every line, not only those drawn ("5,000+ lines" past 5,000). */
  summary?: string;
  /** Makes `collapsed` controlled: called with the next state when the toggle is pressed. */
  onToggle?: (collapsed: boolean) => void;
  /** The lines: NoteLine, NoteText and NoteHeading elements. Plain text works too, one line per line: `# Travel` is a heading, `Flights: $450 → $450.00` a line with its result (split at the last arrow with a space on each side, so `Jacket:$80→$60.00` stays prose), anything else prose. At most 200 lines are drawn; a last caption says how many more there are ("466 more lines"). */
  children?: React.ReactNode;
}
export declare function Note(props: NoteProps): React.ReactElement;

export interface NoteLineProps extends NuiCommonProps {
  /** The Solve expression, drawn in `text-mono` (DM Mono 14/24) with syntax colors (Highlight). */
  expr?: string;
  /** The engine's result for this line, right-aligned in `text-mono-medium` and `result`. Never computed by the kit. */
  result?: React.ReactNode;
  /** The engine's error message. Replaces the result with a `circle-alert` icon at `xs` and is shown in full under the expression in `text-caption` and `danger`, read out after "Error: " (a 48 row for a one-line message). With `errorSummary`, it moves into the phrase's Tooltip instead. */
  error?: string;
  /** A short phrase for the error ("unit doesn't fit"), from the app. It takes the result's place in `text-caption` `danger` and the row stays 24: the expression takes a dotted `danger` underline, and the phrase gives way to it, keeping at least `space-16` (64) and ending in an ellipsis. With an `error`, the phrase takes focus and its Tooltip (on hover and on focus) holds the full message, named as its `aria-describedby`; without one, its own words are its `title`. Read out after "Error: ". Capped at 80 characters, without direction overrides; only invisible characters is no phrase. */
  errorSummary?: string;
  /** A find match: a `warning-soft` row (find wins over the other fills), read out as "Match: ". `'current'` (the match shown) adds a `stroke-emphasis` bar in `warning` at the row's start, read out as "Current match: ". `true` or `'true'` is `'match'`. */
  matched?: boolean | 'true' | 'false' | 'none' | 'match' | 'current';
  /** The line being edited: a `muted` row fill (a `CanvasText` hairline round the row in forced colors). */
  active?: NuiBool;
  /** A line the board agent just changed: an `assistant-soft` row fill (a dashed `Highlight` hairline in forced colors). */
  changed?: NuiBool;
  /** Draws a text caret after the expression, for an editing mockup: a 2px (`stroke-emphasis`) bar in `foreground`, 18 high, centered on the 24 row. */
  caret?: NuiBool;
  /** Used when `expr` is absent: a string is highlighted as an expression, a node is drawn as given. */
  children?: React.ReactNode;
}
export declare function NoteLine(props: NoteLineProps): React.ReactElement;

export interface NoteTextProps extends NuiCommonProps {
  /** The prose line, in `text-body` (15/24) and `foreground`. Direction follows the text (`dir="auto"`). */
  children?: React.ReactNode;
}
export declare function NoteText(props: NoteTextProps): React.ReactElement;

export interface NoteHeadingProps extends NuiCommonProps {
  /** The heading text, drawn after `# ` in `text-mono-medium` and `muted-foreground`, one 24 row with 8 above it after the first line. A leading `#` in the text is not doubled. */
  children?: React.ReactNode;
  /** A heading's level, 1 to 3: its text in `text-title`, `text-heading` or `text-label` on a 24 row, with no `#` mark (#1742 amendment). */
  level?: 1 | 2 | 3;
}
export declare function NoteHeading(props: NoteHeadingProps): React.ReactElement;

/** A table cell: plain text, or a Solve expression with the engine's result. */
export type NuiTableCell = string | number | { expr?: string; result?: React.ReactNode } | React.ReactElement | null;

/** A cell in the host's rows: `row` is the row's place in `rows` as given (a blank row the table skips still counts), `column` the cell's place in its row, both from 0. */
export interface NuiTableCellRef { row: number; column: number }

export interface TableBlockProps extends Omit<NuiCommonProps, 'title'>, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'title' | 'cell'> {
  /** Root element id. It also names the item's title and body (`<id>-title`, `<id>-body`), so items rendered to markup one call at a time never reuse one another's ids; without one (or with one holding a space), React's id is used. */
  id?: string;
  /** The table's name, in `text-heading`. Also a slot. */
  title?: React.ReactNode;
  /** The app's own header actions, read as Note's `actions` are: before More, shown at rest. Also a slot. */
  actions?: React.ReactNode;
  /** The header's icon, read as Note's is: a plain Icon at `md`, `leading-gap` before the title. Default `'table'`. `false`, `'none'` or `'false'` draws no icon and no gap. */
  icon?: string | false;
  /** Colors the icon: `tone-<tone>-fg`, or `muted-foreground` for `'neutral'`. Default `'blue'`. */
  tone?: NuiTone;
  /** Column heads (32 rows: 6 + 20 + 6, `text-label` on `muted`): a list, or `"item|cost|each of 4"`. At most 12 are drawn; a caption under the table counts the rest. */
  columns?: string[] | string;
  /** Rows: arrays of cells, objects keyed by column head or `"a|b"` strings; or one string holding the rows, as a JSON array or as text with rows separated by line breaks or `;` and cells by `|` (`"ryokan|1,200;food|300"`). A comma never splits a cell. At most 200 rows and 12 cells a row are drawn; a caption under the table counts the rest ("250 more rows"). */
  rows?: Array<NuiTableCell[] | Record<string, NuiTableCell> | string> | string;
  /** Alignment per column. A column whose cells all read as numbers (or are expressions) is right-aligned by default: `"1200"`, `"1,512"`, `"1 512"`, `"$450.00"`, `"450.00 g"`, `"-25%"`, `"(3)"`. A cell over 64 characters never reads as a number. */
  align?: Array<'left' | 'right'> | string;
  /** Aggregates on a `muted` strip under the table, stacked 24 a row (40 for one, 64 for two): `{ label, value }` objects, or `"label: value"` strings separated by `|` ("Average · cost: 504|Total · cost: 1,512"), or an element, which is one aggregate's value labeled "Total". A string never splits on a comma. At most 6.
   *
   * Also a slot: a `Nui.Slot name="footer"` or a child with `slot="footer"`. Its text is read as the string form, with runs of text joined first (so text split across lines or pieces reads as one string), and each component in it is one aggregate's value labeled "Total", in order. The prop wins over the slot. */
  footer?: Array<{ label?: React.ReactNode; value: React.ReactNode } | string | React.ReactElement> | string;
  /** Width in px (200 to 2400). Default 400 (`dot-gap` × 20, on the canvas grid). */
  width?: number | string;
  /** Whether the table can fold to its header. Default `true`. */
  collapsible?: NuiBool;
  /** Folded: the header only, with the first footer aggregate (or `summary`) on its right. */
  collapsed?: NuiBool;
  /** The folded header's right side when there is no footer, e.g. "8 rows". Defaults to a count of every row, not only those drawn ("5,000+ rows" past 5,000). */
  summary?: string;
  /** Makes `collapsed` controlled: called with the next state when the toggle is pressed. */
  onToggle?: (collapsed: boolean) => void;
  /** A line under the title, read as Note's `badge` is (a string, or `{ author, text? }`): the header grows from 56 to 80. Hidden when folded. */
  badge?: React.ReactNode | { author?: NuiPerson; text?: string };
  /** Folded only: the read-only peek under the header, as Note's, holding the table and its footer; named "Peek: <title>" ("Peek: Untitled table"). */
  peek?: NuiBool;
  /** Folded only: the "Changed since you looked" dot before the folded answer. */
  activity?: NuiBool;
  /** Being edited in place (SPEC.md section 6): `'title'`, `true` or `'true'` makes the title an InlineText field, as Note's; `'cell'` (or no `editing` at all) with `editingCell` edits that cell. Either draws the editing frame (the selection edge and halo, no handles). */
  editing?: 'title' | 'cell' | NuiBool;
  /** The cell being edited, `{ row, column }` from 0 in the host's rows (or its JSON text from markup): its text (a formula's expression, never its result) becomes a bare InlineText field in the cell, and the cell draws a 1px `selection` edge inside its box, so the table does not move. A cell that is not drawn (past the caps), a negative, fractional or non-number place, and `editing="title"` edit no cell. */
  editingCell?: NuiTableCellRef | string;
  /** Called with the part and the committed text, and for a cell with the cell: `onCommit('cell', '1,350', { row: 0, column: 1 })`. The title is trimmed and at most 500 characters, as is a cell. */
  onCommit?: (part: 'title' | 'cell', value: string, cell?: NuiTableCellRef) => void;
  /** Called with the part (and the cell) on Escape, and when the title or a cell is left empty. */
  onCancel?: (part: 'title' | 'cell', cell?: NuiTableCellRef) => void;
  /** Called with `'title'` on a double click, F2 or Enter on the title, and with `'cell'` and the cell on a double click on a cell. Not called from a folded table's peek, which is read only. */
  onEditRequest?: (part: 'title' | 'cell', cell?: NuiTableCellRef) => void;
}
export declare function TableBlock(props: TableBlockProps): React.ReactElement;

export interface StickyProps extends NuiCommonProps, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'content'> {
  /** Root element id; the states' description is `<id>-state`. Without one, React's id is used. */
  id?: string;
  /** The sticky's color. Default `'amber'`. */
  tone?: 'amber' | 'pink' | 'green' | 'blue' | 'violet';
  /** Who wrote it: a 24 Avatar and the name, `leading-gap` (12) apart, in `text-caption` at the foot. The name ends in an ellipsis with its full text as a `title`. */
  author?: string;
  /** Width in px (120 to 800). Default 220 (`dot-gap` × 11). The height follows an 11:9 shape in whole dots of the canvas grid (180 at the default; 220 at 260 wide, not 212.7) and grows with the text. */
  width?: number | string;
  /** The text, in `text-body`, 12 in from the edges. Line breaks in a string are kept. Drawn through InlineText, so it is edited where it stands. */
  children?: React.ReactNode;
  /** `'content'`, `true` or `'true'`: the text becomes a multiline InlineText field in the same box (bare: the sticky draws the editing frame round its whole box), the caret at the end; Enter adds a line, Ctrl Enter or Cmd Enter commits, Escape cancels. An empty sticky shows an empty field. */
  editing?: 'content' | NuiBool;
  /** Called with `'content'` on a double click anywhere on the sticky (an empty one too), or F2 or Enter on its text. */
  onEditRequest?: (part: 'content') => void;
}
export declare function Sticky(props: StickyProps): React.ReactElement;

export interface ImageCardProps extends Omit<NuiCommonProps, 'title'>, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'title' | 'caption'> {
  /** Root element id. It also names the item's title and body (`<id>-title`, `<id>-body`), so items rendered to markup one call at a time never reuse one another's ids; without one (or with one holding a space), React's id is used. */
  id?: string;
  /** The image's name, in `text-label`, one line, 16 from the card's sides like every card's text. Also the image's alt text unless `alt` is given: a title slotted as an element (a span, a Badge) gives the words it holds. */
  title?: React.ReactNode;
  /** One or two lines in `text-caption` `muted-foreground`; a longer caption ends in an ellipsis and carries its full text as a `title`. */
  caption?: React.ReactNode;
  /** Where it came from ("Added from Files", "Kyoto · Sunday"), in `text-caption` `subtle-foreground`. */
  source?: React.ReactNode;
  /** The media's shape, inset 6 from the card's edge with an 8 corner. Default `'4:3'`. */
  ratio?: '4:3' | '16:9' | '1:1' | '3:4';
  /** Image URL (http, https, blob, a data:image URL or a relative path). Script URLs are refused and the placeholder is drawn. */
  src?: string;
  /** Alternative text for `src`. Defaults to the title. */
  alt?: string;
  /** The placeholder drawn when there is no `src`: calm scenes made from tone gradients and simple shapes, never a fake photo, with no mark laid over them (the drawing already says "image"). `'none'` draws an `image` glyph at `xl` on `muted`. Default `'gates'`. */
  art?: 'gates' | 'mountain' | 'city' | 'food' | 'none';
  /** Width in px (120 to 1600). Default `note-width` (320). */
  width?: number | string;
  /** `'title'`, `true` or `'true'` edits the title, `'caption'` the caption, each as an InlineText field in its own place (the caption wraps over lines and Enter commits it). A part edited while empty shows its field with "Add a title" or "Add a caption". The card draws the editing frame. */
  editing?: 'title' | 'caption' | NuiBool;
}
export declare function ImageCard(props: ImageCardProps): React.ReactElement;

export interface LinkCardProps extends Omit<NuiCommonProps, 'title'>, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'title'> {
  /** Root element id. It also names the item's title and body (`<id>-title`, `<id>-body`), so items rendered to markup one call at a time never reuse one another's ids; without one (or with one holding a space), React's id is used. */
  id?: string;
  /** The page's title, in `text-heading`, at most two lines, 8 under the 24 site row. It is the link, and it covers the whole card, so the card is one target with the kit's focus ring around it. The link is not draggable: a drag that starts on it moves the card on the canvas rather than dragging the address out. Its `title` holds the full title and, on a second line, the description, since the link covers the description's own tooltip. */
  title?: React.ReactNode;
  /** The address. Shown without its scheme or `www.` in `text-caption`; a bare domain links over https. Only http, https and mailto become links, and only a link draws the `external-link` arrow (`xs`). */
  url?: string;
  /** Up to three lines in `text-small` `muted-foreground`, 4 under the title, with its full text as a `title`. On a link it is also the link's accessible description (`aria-describedby`). The card is 80 high without one and 104 with one line. */
  description?: React.ReactNode;
  /** The letter in the round 24 favicon (an Avatar). Defaults to the first letter of the domain, then of the title. With no letter to show, a plain `link` glyph at `md` in the card's tone stands in its place, in the same 24 site row. Either is `leading-gap` (12) before the domain. */
  favicon?: string;
  /** Tone of the favicon, or of the `link` glyph that stands in for it. Default `'green'` (the Link tone). */
  tone?: NuiTone;
  /** Width in px (160 to 1600). Default `note-width` (320). */
  width?: number | string;
  /** The page's preview image, above the site row: 16:9, inset `space-1-5` (6) from the card's edge with a `radius-md` (8) corner and a hairline, as ImageCard's media is, `space-3` above the site row. Decorative (empty alt, hidden from assistive technology): the title names the page. Read as ImageCard's `src` (http, https, blob, a `data:image` URL or a relative path); a script or a non-image data URL draws the plain card. */
  image?: string;
  /** `'title'`, `true` or `'true'`: the title becomes an InlineText field (wrapping, Enter commits), and the link is left out while it is edited, so a click places the caret rather than opening the page. The card draws the editing frame. */
  editing?: 'title' | NuiBool;
  /** Called with `'title'` on a double click on the card's title or link, or F2 on the link (Enter keeps following it). */
  onEditRequest?: (part: 'title') => void;
}
export declare function LinkCard(props: LinkCardProps): React.ReactElement;

export interface VideoCardProps extends Omit<NuiCommonProps, 'title'>, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'title'> {
  /** Root element id. It also names the item's title and body (`<id>-title`, `<id>-body`), so items rendered to markup one call at a time never reuse one another's ids; without one (or with one holding a space), React's id is used. */
  id?: string;
  /** The video's name, in `text-label`, one line. The play button (a glass 48 circle with a `play` glyph at `xl`) is labeled "Play <title>", from the title's words whether it is a string or slotted as an element; a title with no words (an icon alone) leaves "Play video". */
  title?: React.ReactNode;
  /** Where it came from, in `text-caption` `subtle-foreground`. */
  source?: React.ReactNode;
  /** Running time ("4:12"), in `text-mono-small` on a 20 glass pill at the media's lower right. */
  duration?: string;
  /** Width in px (160 to 1600). Default `note-width` (320). */
  width?: number | string;
  /** `'title'`, `true` or `'true'`: the title becomes an InlineText field in its place ("Add a title" while empty). The card draws the editing frame. */
  editing?: 'title' | NuiBool;
}
export declare function VideoCard(props: VideoCardProps): React.ReactElement;

export interface FrameProps extends Omit<NuiCommonProps, 'title'>, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'title'> {
  /** Root element id. It also names the item's title and body (`<id>-title`, `<id>-body`), so items rendered to markup one call at a time never reuse one another's ids; without one (or with one holding a space), React's id is used. */
  id?: string;
  /** The region's name, in `text-label` `muted-foreground`, above the region, as wide as its words (an ellipsis past the frame's width). Drawn through InlineText; an empty title draws "Frame" in `subtle-foreground`. */
  title?: React.ReactNode;
  /** Width in px (120 to 8000). Default 640 (`dot-gap` × 32). */
  width?: number | string;
  /** Height of the region in px (80 to 8000), not counting the 24 title band above it (a 20 line and 4 under it). Default 400 (`dot-gap` × 20). */
  height?: number | string;
  /** Tints the region softly with a tone. Default `'neutral'` (plain `canvas-frame`). */
  tone?: NuiTone;
  /** Canvas items, placed with `position: absolute` and `left`/`top` inside the region (placed items ignore its 12px padding; flowed content keeps it). */
  children?: React.ReactNode;
  /** A frame is selectable (drop 4). Selected: the region's whole edge in `selection` with the 1px shadow and the halo, the title band on `selection-soft` in `foreground`, and the handles on the region's corners (the dots and the rotate glyph place from the region too). */
  selected?: NuiBool;
  /** `'title'`, `true` or `'true'`: the title becomes an InlineText field in its band, which is the frame's name while it is edited. The frame draws the editing frame round its region. */
  editing?: 'title' | NuiBool;
  /** Called with `'title'` on a double click, F2 or Enter on the title. */
  onEditRequest?: (part: 'title') => void;
}
export declare function Frame(props: FrameProps): React.ReactElement;

/** One idea: a label on its own (`"Kyoto"`), or an object. */
export type NuiMindNode = string | number | {
  /** The idea's words, one line; past 256 wide it ends in an ellipsis with its full text as a `title`. Capped at 500 characters, without direction overrides. Empty or invisible draws "Untitled idea" in `subtle-foreground`. */
  label?: string;
  /** A first-level idea's tone (its pill's bg and border; its descendants carry it as `data-tone`). Unset, the branches take signal, blue, green, amber, violet, pink in turn. Ignored below the first level. */
  tone?: NuiTone;
  /** Folded: its descendants are hidden and a `+N` count (`text-mono-small` in a 20 `muted` circle) follows it, counting every hidden idea, read as "N folded ideas" and part of the idea's name. */
  collapsed?: NuiBool;
  /** The idea with focus in the app: a `stroke-emphasis` `selection` outline with the `selection-halo` outside it, and `aria-selected`. The first one marked is where the keyboard starts. */
  selected?: NuiBool;
  /** Being edited: its label becomes a bare InlineText field in the same pill (the pill's `selection` outline is its editing frame), its text selected. The first idea marked is the one edited. */
  editing?: NuiBool;
  /** The ideas under it. */
  children?: NuiMindNode[];
};

/** What a MindMap reports: the action and the idea's path from the central idea (`[]` is the center, `[1, 0]` the first idea under the second branch). */
export type NuiMindAction = 'select' | 'add-child' | 'add-sibling' | 'rename' | 'remove' | 'toggle';

export interface MindMapProps extends NuiCommonProps, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'idea'> {
  /** Root element id; inner ids are seeded from it. */
  id?: string;
  /** The tree: a central idea (NuiMindNode), its JSON string, or an outline, one idea a line, two spaces or a tab a level deeper, a leading "- " or "* " dropped, the first line the central idea. At most 200 ideas and 6 levels are drawn; a caption under the map counts the rest ("9 more ideas"), and the count stops at 5,000 with a "+". An idea that holds itself (or an idea above it) is skipped, and a getter is never run. Anything else draws an untitled central idea. */
  root?: NuiMindNode | string;
  /** The block's accessible name. Defaults to the central idea's label, then "Mind map". */
  label?: string;
  /** Selected as a block: the `selection` edge and `selection-halo` round the tree's box (`space-3` out, `radius-xl`) and the corner handles. */
  selected?: NuiBool;
  /** The part is `'idea'`. `'idea'`, `true` or `'true'` edits the first idea marked selected (else the central idea); an idea whose own data says `editing` wins. Its label becomes a bare InlineText field in its pill; the map draws the editing frame round its box. Keys typed in the field are the field's: the tree's arrows, Space, Tab and Delete do nothing there. */
  editing?: 'idea' | NuiBool;
  /** Called with `'idea'`, the committed label (trimmed, at most 500 characters) and the idea's path. */
  onCommit?: (part: 'idea', value: string, path?: number[]) => void;
  /** Called with `'idea'` and the idea's path on Escape, and when the label is left empty. */
  onCancel?: (part: 'idea', path?: number[]) => void;
  /** Called with `'idea'` and the idea's path on a double click on an idea, or F2 in the tree (which `onAction` also hears as `rename`). With it, F2 is taken even when the map has no `onAction`. */
  onEditRequest?: (part: 'idea', path?: number[]) => void;
  /**
   * Makes the map controlled. Called with an action and the idea's path: `select` when focus moves to an idea, `toggle` for Space or the count, `add-child` for Tab (and Enter on the central idea), `add-sibling` for Enter, `rename` for F2, `remove` for Delete. The app changes `root` in reply. Without it, Space and the count fold and unfold on their own and nothing else changes: Tab, Enter, F2 and Delete are not taken, so Tab moves on to the next part rather than holding a keyboard user in a map that cannot change.
   *
   * Keyboard: the block is the one Tab stop. Enter or an arrow enters the tree (a `tree` of `treeitem`s with level, set size, position and expanded state, one roving `tabindex`); Up and Down move through the visible ideas, Home and End jump to the ends, Right opens a folded idea or moves to its first child, Left folds an open one or moves to its parent (both mirrored right to left), and Escape returns focus to the block.
   */
  onAction?: (action: NuiMindAction, path: number[]) => void;
}
/** A tree of ideas on the canvas, with no card: the central idea a `control-lg` (40) `card` pill with `shadow-card`, first-level ideas `control-md` (36) pills in their tone, deeper ideas `control-sm` (32) with no fill; children `space-8` (32) across and `space-3` (12) apart, joined by `stroke-emphasis` elbow lines in `connector`. */
export declare function MindMap(props: MindMapProps): React.ReactElement;
/** What a key does inside a MindMap's tree. */
export type NuiMindKeyAction = '' | 'next' | 'previous' | 'first' | 'last' | 'forward' | 'back' | 'toggle' | 'leave' | 'add-child' | 'add-sibling' | 'rename' | 'remove';
export declare namespace MindMap {
  /** The tree's key map: `keyAction('Tab', { controlled: true })` is `'add-child'`, `keyAction('Tab', {})` is `''` (not taken). An edit is taken only when `controlled`, except F2, which `editable` (an `onEditRequest`) also takes as `'rename'`; Right and Left swap when `rtl`; Alt, Ctrl and the Windows key leave every key alone. Anything that is not a key name gives `''`. */
  function keyAction(key: unknown, options?: { shift?: boolean; alt?: boolean; ctrl?: boolean; meta?: boolean; controlled?: boolean; editable?: boolean; root?: boolean; rtl?: boolean }): NuiMindKeyAction;
}

/** A color the person chose for a shape, a line or text: a kit tone (its `-bg` for a fill, its `-fg` for a line or text), a `palette-*` token name from the style popover (`'palette-cyan'`), a hex color they added (`'#0d99ff'`, 3, 4, 6 or 8 digits), or `'none'`. Anything else (a tone name with spaces, a CSS function, markup, a prototype word) draws the role's default. */
export type NuiPaint = NuiTone | 'none' | `palette-${string}` | `#${string}`;

export interface ShapeProps extends NuiCommonProps, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'content'> {
  /** Root element id; the states' description is `<id>-state`. */
  id?: string;
  /** The outline. Default `'rectangle'`; `'rounded'` has `radius-lg` (10) corners. */
  kind?: 'rectangle' | 'rounded' | 'oval' | 'rhombus' | 'triangle';
  /** Width and height of its box in px (16 to 8000). Default 160 by 160 (`dot-gap` × 8). The outline is an SVG of exactly this box, the line inset by half its thickness so the whole line sits inside. */
  width?: number | string;
  height?: number | string;
  /** The fill. Default `card`. A tone draws its `-bg`. */
  fill?: NuiPaint;
  /** The line. Default `foreground`. A tone draws its `-fg`. */
  borderColor?: NuiPaint;
  /** Default `'solid'`. Dashes are three thicknesses long with two between; dots are round, two thicknesses apart. `'none'` draws no line. */
  borderStyle?: 'solid' | 'dashed' | 'dotted' | 'none';
  /** The line's thickness in px, 0 to 48. Default 2 (`stroke-emphasis`). */
  borderWidth?: number | string;
  /** Fades the fill and the line (never the text): 0 to 1, a percentage past 1 (`40`), or `"40%"`. Default 1. */
  opacity?: number | string;
  /** The text's color. Default `foreground`. A tone draws its `-fg`. */
  textColor?: NuiPaint;
  /** The text's alignment. Default `'center'`. */
  align?: 'start' | 'center' | 'end';
  /** The shape's accessible name (it is a `group` described as "shape"). Defaults to its text, then "Shape". */
  label?: string;
  /** The text inside, `text-body`, centered in the part of the outline that holds it, through InlineText (multiline, bare). */
  children?: React.ReactNode;
  /** `'content'`, `true` or `'true'`: the text becomes a field in place, the caret at the end. A double click on the shape asks for it. */
  editing?: 'content' | NuiBool;
}
/** A shape the Shapes tool draws (rectangle, rounded rectangle, oval, rhombus, triangle), with text inside edited in place. Exports as SVG. */
export declare function Shape(props: ShapeProps): React.ReactElement;

/** A point of a freehand line: `[x, y]` or `{ x, y }`, in px. */
export type NuiInkPoint = [number, number] | { x: number; y: number };

export interface InkProps extends NuiCommonProps, NuiItemStates, NuiItemSelection {
  /** Root element id; the states' description is `<id>-state`. */
  id?: string;
  /** The points the pen passed through, in px on the board: a list, its JSON text, or `"x,y x,y"`. At most 10,000; a coordinate that is not a finite number within 1,000,000 drops its point. The drawing's box is their bounds grown by half the line, so the line sits inside it; its position on the board is the host's. */
  points?: NuiInkPoint[] | string;
  /** The line's color. Default `foreground`. A tone draws its `-fg`. */
  color?: NuiPaint;
  /** The line's thickness in px, 0.5 to 48. Default 2 (`stroke-emphasis`). Round caps and joins. */
  thickness?: number | string;
  /** 0 to 1, a percentage past 1, or `"40%"`. Default 1. */
  opacity?: number | string;
  /** The drawing's accessible name (an `img`). Default "Drawing", or "Empty drawing" with no points. */
  label?: string;
  /** Ink has no text: the editing props a board hands every item are accepted, ignored and kept off the DOM. */
  editing?: unknown;
  /** Accepted and ignored (Ink has no text). */
  onCommit?: (...args: never[]) => void;
  /** Accepted and ignored (Ink has no text). */
  onCancel?: (...args: never[]) => void;
  /** Accepted and ignored (Ink has no text). */
  onEditRequest?: (...args: never[]) => void;
}
/** A freehand line the Pen tool draws: one smooth path through its points. Exports as SVG. */
export declare function Ink(props: InkProps): React.ReactElement;
export declare namespace Ink {
  /** Reads `points` as Ink does: `[[x, y], …]` at most 10,000, bad points dropped. */
  function points(v: unknown): Array<[number, number]>;
  /** The SVG path data Ink draws through the points: straight to the first midpoint, then quadratic curves through each midpoint. */
  function path(points: Array<[number, number]>): string;
}

export interface TextBlockProps extends NuiCommonProps, NuiItemStates, NuiItemSelection, NuiInlineEditProps<'content'> {
  /** Root element id; the states' description is `<id>-state`. */
  id?: string;
  /** The text's type style: `'sm'` `text-body` (the default), `'md'` `text-heading`, `'lg'` `text-title`, `'xl'` `text-title-lg`. */
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** The text's color. Default `foreground`. A tone draws its `-fg`. */
  color?: NuiPaint;
  /** Default `'start'`. */
  align?: 'start' | 'center' | 'end';
  /** A width in px (40 to 4000) makes it a wrapping column. Without one it is as wide as its longest line (auto width, as the Text tool draws), never wider than its container. */
  width?: number | string;
  /** Shown in `subtle-foreground` while it is empty. Default "Add text". */
  placeholder?: string;
  /** The text, through InlineText (multiline, bare), `space-1` by `space-2` inside its box. Line breaks are kept. */
  children?: React.ReactNode;
  /** `'content'`, `true` or `'true'`: the text becomes a field in place, as wide as it is, the caret at the end. */
  editing?: 'content' | NuiBool;
}
/** Free text on the board, edited in place, auto width. Exports as Markdown. */
export declare function TextBlock(props: TextBlockProps): React.ReactElement;


// ---- 60-canvas ----
// ---- 60-canvas: Toolbar, ToolbarButton, ToolbarSeparator, ToolbarText, Connector, Minimap, AskBar, AgentCursor, SelectionFrame, ZoomControl, BoardActions, ToolRail, ToolFlyout, ContextToolbar, StylePopover, BoardView, PromptBox, FindBar, ReplayTimeline ----
// NuiTone and NuiCommonProps are declared in 10-actions; NuiBool (a boolean or the
// strings "true" / "false", as static canvas markup passes it) in 20-forms; Platform in 00-core; NuiMenuItem in 30-surfaces.
// Slots: every React.ReactNode prop below (BoardView's slots and items, AskBar's context,
// PromptBox's heading and hints, the labels of Connector, AgentCursor and SelectionFrame,
// ZoomControl's menu) can also be filled by a child: a Nui.Slot with name="<prop>", or any child
// with slot="<prop>". The explicit prop wins.

/** A number, or a numeric string from static canvas markup such as `"240"`. */
export type NuiNumberish = number | string;

/** A rectangle in percent of the minimap: an object, or a string `"x y w h [tone]"` (spaces, commas or colons). */
export type NuiMinimapRect = { x: number | string; y: number | string; w: number | string; h: number | string; tone?: NuiTone } | string;

export interface ToolbarProps extends NuiCommonProps {
  /** Direction of the tools. `vertical` is the tool rail and the zoom group; `horizontal` is the selection toolbar. Default `'horizontal'`. */
  orientation?: 'horizontal' | 'vertical';
  /** Fill. `glass` floats over the canvas (frosted, `glass` + `blur-glass`); `surface` is ref5's white control group (`glass-strong`: white in light, frosted in dark; hairline `border`, `shadow-card`); `card` is the floating chrome's panel (drop 4: the `card` fill, a 1px `border` edge drawn inside, `shadow-card`, radius-lg, a 4 inset and tools 4 apart), as the tool rail and the zoom card draw it; `ink` is the inverted bar (`primary`), where the active tool turns paper. Default `'glass'`. */
  variant?: 'glass' | 'surface' | 'card' | 'ink';
  /** Accessible name of the toolbar (`aria-label`), such as "Tools" or "Zoom". Default `'Canvas tools'`. */
  label?: string;
  /** Size of every tool in it: `default` tools are 36 (`control-md`), `sm` tools 32 (`control-sm`), `lg` tools 40 (`control-lg`, with 24 glyphs: the tool rail). A tool's own `size` still wins. When not given, a toolbar whose tools are all `sm` (or all `lg`) takes that size, however they are written (directly, in a nested list from `tools.map(...)`, or inside a Fragment). Notorious addition to the contract. Default `'default'`. */
  size?: 'default' | 'sm' | 'lg';
  /** How many tools show before the rest fold into More, with `overflow="menu"`: a toolbar holding more than `max` ToolbarButtons draws its first `max - 1` and a More tool in the last place. A whole number from 1 (2.9 reads 2); anything else (`NaN`, `0`, `-1`, `Infinity`, a word) reads 3. Readouts (ToolbarText) and separators are not counted. Default `3`. */
  max?: NuiNumberish;
  /** What a toolbar does with more tools than it shows. `menu` folds the tools past `max - 1` into a More tool (`ellipsis`, `aria-haspopup="menu"`); a separator after the cut, or left last before More, is dropped, and readouts keep their place. `scroll` keeps every tool on one line and scrolls along it when its parent gives it less room (`max-height` or `max-width` 100%), its tools still 44 apart; a toolbar drawing a tooltip open does not clip. `none` keeps every tool: a row wraps, a column grows. Default `'menu'` for a horizontal toolbar, `'scroll'` for a vertical one. */
  overflow?: 'menu' | 'scroll' | 'none';
  /** Accessible name and tooltip word of the More tool. Blank or invisible text reads the default. Default `'More'`. */
  moreLabel?: string;
  /** The More tool's menu is open: `aria-expanded="true"` and the tool's pressed look. The app draws the Menu itself. */
  moreOpen?: NuiBool;
  /** Called when More is pressed, with the tools it holds, in order, as fresh objects: each tool's `label` (as the tool reads it), `icon` and `value` (the tool's `value`, else its label). The app draws their Menu from it. Anything that is not a function is ignored. */
  onMore?: (hidden: Array<{ label: string; icon: string; value: string }>) => void;
  /** ToolbarButton, ToolbarSeparator and ToolbarText elements, directly or in nested lists and Fragments (up to four levels and 200 parts), each also inside the canvas's `display: contents` wrapper (up to four deep), which the toolbar reads through. Loose strings and numbers at any of those levels become a ToolbarText cell; blank ones are dropped. A toolbar with nothing to draw is not drawn. In a `vertical` toolbar the parts line up at the start: icon-only tools stay 36 squares, and a tool with `showLabel` runs the column's width. */
  children?: React.ReactNode;
}
/** A row or column of canvas tools with `role="toolbar"`: tools 8 apart (44 from one tool to the next) inside a 4 inset, radius-xl, 46 across with default tools. Tells its parts its orientation, variant and size; past `max` tools a row folds the rest into More. */
export declare function Toolbar(props: ToolbarProps): React.ReactElement;

export interface ToolbarButtonProps extends NuiCommonProps {
  /** The button's own id, on the `<button>` itself (also inside its tooltip), so a mockup anchors a flyout or a menu to the tool by id. */
  id?: string;
  /** Kit icon name (a Material Symbol, drawn through Icon), such as `"mouse-pointer-2"` or `"assistant"` (Ask an agent), or a registered `ms:` name: 20 (`icon-lg`) on a default tool, 18 (`icon-md`) at `sm`, 24 (`icon-xl`) at `lg`, filled while the tool is active. A tool with no icon shows its label as text. */
  icon?: string;
  /** Required in practice: the tool's name. It is the `aria-label` of an icon-only tool, the tooltip text, and the visible text when `showLabel` is on. Falls back to a word for the icon when the kit draws that icon (`assistant` and `sparkles` read "Ask an agent"), then "Tool": an unknown name (`grid_view`, `constructor`) lends no word. */
  label?: string;
  /** The tool is on: the `selection-soft` fill with the icon in `selection` (filled) and the label in `foreground`, so the current tool reads as selected, never as an error; on an ink toolbar it turns paper. Giving `active` at all (true or false) also sets `aria-pressed`, for tools that toggle. */
  active?: NuiBool;
  /** Keeps the glyph outlined while `active` (the board parts map, drop 4 item 13): ToolRail, BoardActions and the Minimap toggle pass it, so a current Shapes tool is not a solid square nor Frame a filled #. Default `false` (the active glyph is filled). */
  outline?: NuiBool;
  /** Shortcut shown as key caps in the tooltip and set as `aria-keyshortcuts`, such as `"N"`, `"Ctrl +"` (`"Control+Plus"`) or `"Mod J"` (Ctrl J on Windows, ⌘ J on macOS). Drawn and announced only when every key is a modifier, a named key, F1 to F24 or one visible character; anything else is neither. */
  kbd?: string;
  /** How the shortcut is written: `windows` (Ctrl, Alt, Shift, Win) or `macos` (⌘ ⌥ ⇧ ⌃). Default `'windows'`. */
  platform?: 'windows' | 'macos';
  /** Shows the label beside the icon, for the selection toolbar's "Ask an agent". */
  showLabel?: NuiBool;
  /** Height: `default` 36 (`control-md`, radius-lg, a 44 target), `sm` 32 (`control-sm`, radius-md, a 40 target) or `lg` 40 (`control-lg`, the tool rail's tools): the tool plus the toolbar's gap, so neighboring targets meet. Icon-only tools are squares of that size. Defaults to the toolbar's size, else `'default'`. */
  size?: 'default' | 'sm' | 'lg';
  /** Color. `ink` (default) is active in `primary`; `assistant`, for Ask an agent only, draws the resting icon and words in `assistant` and is active in the `signal` fill. `signal` is the deprecated name of `assistant` and draws it (`data-tone="assistant"`). Default `'ink'`. */
  tone?: 'ink' | 'assistant'
    /** @deprecated Use `'assistant'`; `signal` draws it. */
    | 'signal';
  /** The tool opens something: More's menu, the zoom level's menu, a dialog or a list. Sets `aria-haspopup`, and `aria-expanded` from `open`. Anything else is ignored. Notorious addition to the contract. */
  popup?: 'menu' | 'dialog' | 'listbox';
  /** With `popup`, what it opens is open: `aria-expanded="true"` and the tool keeps its hover tint, its pressed look. Ignored without `popup`. */
  open?: NuiBool;
  /** What a Toolbar's More reports for this tool when it holds it (`onMore`). Default the tool's label. */
  value?: string;
  /** Draws the tooltip open (label and key cap) for a mockup of a hovered tool: `true` picks the side from the toolbar (right of a column, below a row), or name a side. Notorious addition to the contract. Default off. */
  tooltip?: NuiBool | 'top' | 'bottom' | 'left' | 'right';
  /** Disables the tool and dims it to 50%, as Button does. */
  disabled?: NuiBool;
  /** The tool is off for now (Undo with nothing to undo) but still a target: it draws dimmed, sets `aria-disabled` and `data-unavailable`, keeps the pointer and takes the keyboard, so its tooltip can say why; the host ignores its press. Unlike `disabled`, which removes it from both (#1715 amendment). */
  unavailable?: NuiBool;
  /** Click handler. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** Visible text when `showLabel` is on, in place of `label`. */
  children?: React.ReactNode;
}
/** One tool in a Toolbar: a square `button` with a kit icon, an active state (filled glyph), an optional popup and an optional tooltip; its target reaches across the toolbar gap. */
export declare function ToolbarButton(props: ToolbarButtonProps): React.ReactElement;

export interface ToolbarSeparatorProps extends NuiCommonProps {
  /** Direction of the rule. Defaults to across the toolbar: `vertical` in a horizontal toolbar, `horizontal` in a vertical one (and `vertical` outside a toolbar). */
  orientation?: 'horizontal' | 'vertical';
}
/** A 1px rule 20 long between groups of tools, in the toolbar's edge color, with 4 (`space-1`) of margin on each side on top of the toolbar's 8 gap: two groups 25 apart. */
export declare function ToolbarSeparator(props: ToolbarSeparatorProps): React.ReactElement;

export interface ToolbarTextProps extends NuiCommonProps {
  /** DM Mono with tabular figures, for numbers such as "100%". Set `false` for words ("3 selected"). Default `true`. */
  mono?: NuiBool;
  /** The readout. One short value; longer text is cut with an ellipsis at 192. In a column it never sets the column's width: it has the rail's 44 (room for "25600%"), and anything wider ends in an ellipsis. A readout with nothing visible is not drawn. */
  children?: React.ReactNode;
}
/** A muted readout cell inside a Toolbar, such as the zoom level: as tall as a tool in a row, 28 high in a column. */
export declare function ToolbarText(props: ToolbarTextProps): React.ReactElement;

export interface ConnectorProps extends NuiCommonProps, NuiInlineEditProps<'label'> {
  /** Start x in canvas pixels (relative to the positioned parent). Default 0. Clamped to ±20000. */
  x1?: NuiNumberish;
  /** Start y in canvas pixels. Default 0. */
  y1?: NuiNumberish;
  /** End x in canvas pixels, where the arrow or dot is drawn. Default 160. */
  x2?: NuiNumberish;
  /** End y in canvas pixels. Default 96. */
  y2?: NuiNumberish;
  /** Shape. `vertical` leaves downward and arrives downward (ref5, a node above another); `horizontal` leaves and arrives sideways; `straight` is a line; `auto` picks `horizontal` when the run is wider than it is tall, else `vertical`. Default `'auto'`. */
  curve?: 'auto' | 'horizontal' | 'vertical' | 'straight';
  /** The connector is selected: the line in `selection` at 2 (`stroke-emphasis`), the label pill takes a `selection` edge, and a 10 white handle with a `handle-stroke` edge sits on each end, with an 8 white dot with a `selection` edge on the curve's middle when it has no label (drop 4 item 18; unless `handles` is `false`, or while the label is being edited). Default `false`. */
  selected?: NuiBool;
  /** Draws the two end handles and the middle dot while `selected`. `false` is a highlighted link that cannot be dragged (the selected note's link). Default `true`. */
  handles?: NuiBool;
  /** @deprecated The old name of a highlighted link: the line and pill as `selected`, without the end handles' meaning of a selection. Use `selected`. */
  active?: NuiBool;
  /** Draws the line dashed (4 on, 4 off), for a proposed or indirect link. */
  dashed?: NuiBool;
  /** Ends in a small arrow pointing along the curve; `false` ends in a dot of radius 3. Default `true`. */
  arrow?: NuiBool;
  /** Text in a glass pill 24 high (`chip-sm`) at the curve's midpoint, such as "uses Total". Its words, read through elements too, are the pill's title. With `editing="label"` (or `editing` true) the pill holds an InlineText in place, the same box as the words it replaces, with placeholder "Add a label", so a link with no label yet can be given one; `onEditRequest("label")` is called on a double click, F2 or Enter on the pill, `onCommit("label", text)` on Enter or leaving it, and `onCancel("label")` on Escape. A string is the edited value; elements are drawn as given and edit from their words. */
  label?: React.ReactNode;
}
/** A curved link between two canvas items: an absolutely positioned SVG sized to its own bounding box plus 12, drawn 1 wide; selected it is drawn in `selection` with a handle on each end, and its label is edited in place. */
export declare function Connector(props: ConnectorProps): React.ReactElement;

export interface MinimapProps extends NuiCommonProps {
  /** Width in px (96 to 480). Default 176. */
  width?: NuiNumberish;
  /** Height in px (64 to 360). Default 112. */
  height?: NuiNumberish;
  /** The board's items as rectangles in percent: a list of `{ x, y, w, h, tone }`, a JSON string, or `"x y w h tone|..."`. At most 200 are drawn, from the first 2000 entries; a sensible board is drawn when none is valid. */
  blocks?: NuiMinimapRect[] | string;
  /** The visible part of the board, in percent: `{ x, y, w, h }`, a JSON string or `"x y w h"`. Default `{ x: 3, y: 6, w: 54, h: 68 }`. */
  viewport?: NuiMinimapRect;
  /** Accessible name. Default `'Board overview'`. Notorious addition to the contract. */
  label?: string;
  /** Where others are looking: `{ x, y, w, h, name, tone }` in percent, a JSON string, or `"x y w h [tone] name|..."`. Drawn as 1px outlines in each tone's `-fg` (`neutral` when the tone is not a kit tone), `radius-xs`, under this reader's viewport. At most 12. The names, each cut at 80 characters and said once, join the description ("Also looking: Sam, Research agent"). */
  peers?: Array<{ x?: NuiNumberish; y?: NuiNumberish; w?: NuiNumberish; h?: NuiNumberish; name?: string; tone?: NuiTone }> | string;
  /** The board has no blocks: no tiles whatever `blocks` holds (and not the sample board an empty `blocks` draws), only the viewport on the dots, and the description adds "Empty board". Default `false`. */
  empty?: NuiBool;
}
/** A small glass overview of the whole board, with the visible part outlined 2 wide in the ring color. */
export declare function Minimap(props: MinimapProps): React.ReactElement;

/** One context chip in the Ask bar: a string, or `{ label, icon }`. */
export type NuiAskContext = string | { label?: string; value?: string; icon?: string };

export interface AskBarProps extends Omit<NuiCommonProps, 'id'> {
  /** Placeholder of the empty field. One of only spaces or invisible characters reads the default. Default `'Ask an agent about this board'`. */
  placeholder?: string;
  /** The question typed so far. Uncontrolled (`defaultValue`) unless `onChange` is given. */
  value?: string;
  /** Initial text of an uncontrolled field. */
  defaultValue?: string;
  /** Change handler; with `value`, makes the field controlled. */
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  /** What the assistant will look at, as MetaChips before the field: a list or `"Trip budget|2 notes selected"`, or the chips themselves as nodes (a MetaChip, or a context slot's children), drawn as given. Three are shown, then a "+N" chip. On a short bar the named chips end in an ellipsis; only the "+N" count keeps its width. */
  context?: NuiAskContext[] | string | React.ReactNode;
  /** Shortcut drawn as key caps before the send button and set as the field's `aria-keyshortcuts`. Default `'Mod J'`: Ctrl J (`"Control+J"`) on Windows, ⌘ J (`"Meta+J"`) on macOS. `''`, or a word that is not a key, hides it. When the bar is too short for the field and the caps, the caps step out of sight, and below `bp-ask-bar-compact` (a 240 bar) they hide with the context chips, so the question has 141; the field still announces the shortcut. */
  kbd?: string;
  /** How the shortcut is written: `windows` (Ctrl J) or `macos` (⌘ J). Default `'windows'`. */
  platform?: 'windows' | 'macos';
  /** Width in px (240 to 1200), or a percentage string from markup such as `"100%"` (capped at 100%). Never wider than its container, and never narrower than its parts: 163, or 175 with context. Default 520. */
  width?: NuiNumberish;
  /** The assistant is answering: its mark breathes (`nui-breathe`, still under reduced motion), the field gives way to "An agent is working" (`role="status"`), the key caps hide and the send button becomes Stop (the filled `stop` glyph). */
  busy?: NuiBool;
  /** Accessible name of the bar and its field. Default `'Ask an agent'`. */
  label?: string;
  /** Id of the field (for a `label htmlFor`). Generated when absent. */
  id?: string;
  /** Form field name of the field. */
  name?: string;
  /** `glass` floats over the canvas. `field` is the same bar on a lifted panel (a thread's reply, Activity, a home page): `card` fill, 1px `input` edge, no blur or glass shadow, focus the `ring` edge and halo, and 100% wide unless `width` says otherwise. Default `'glass'`. */
  variant?: 'glass' | 'field';
  /** Draws the assistant's mark before the field. `false` makes a plain message field to people and agents: no mark, and the defaults become placeholder "Write a message", label "Message" and no key caps. Default `true`. */
  mark?: NuiBool;
  /** Accessible name of the send button. While `busy` the button is Stop whatever this says. Default `'Send'`. */
  sendLabel?: string;
}
/** The glass pill, 48 high (`control-xl`), where a person asks the board agent about the board: the assistant's plain 18 mark (`assistant`, `icon-md`, in `assistant`), context chips, the field, key caps and a 36 round send button named "Send" with a 40 target, its parts 12 (`space-3`) apart. */
export declare function AskBar(props: AskBarProps): React.ReactElement;

export interface AgentCursorProps extends NuiCommonProps {
  /** Name in the pill (24 high, `chip-sm`) beside the pointer: "Board agent" for the assistant, an agent's own name ("Research agent") for an agent. `''` draws the pointer alone. Given as elements (a label slot's chip), the cursor is still named by their words, `aria-hidden` parts left out. Default `'Board agent'`. */
  label?: React.ReactNode;
  /** Color of the pointer and pill. `assistant` (default) is ink text on the signal fill, the assistant's color; `signal` draws the same. Other tones use the tone's fg color with card-colored text. Default `'assistant'`. */
  tone?: 'assistant' | NuiTone;
  /** Left in canvas pixels. With `x` or `y` the cursor is absolutely positioned and its tip sits on that point, in a right-to-left document too and whichever side the tag takes (the cursor always lays out left to right, and the other side is the cursor mirrored about its tip). */
  x?: NuiNumberish;
  /** Top in canvas pixels. */
  y?: NuiNumberish;
  /** Which side of the pointer the name tag takes. `end` is the reading end: the right in a left-to-right document, the left in a right-to-left one. `start` is the other side, the whole cursor mirrored about its tip. `auto` takes `start` when the tag at the end would cross that edge of the cursor's positioned container, measured after layout and on resize, and `end` before it is measured (on a server). Read trimmed and in any case; anything else is `end`. Drawn as `data-tag-side` (`end` or `start`, resolved), with `data-tag-auto="true"` for `auto`. Default `'end'`. */
  tagSide?: 'end' | 'start' | 'auto';
}
/** The board agent's or an agent's pointer on the board: the filled pointer at 24 (`icon-xl`) in the tone fill with a 2 card outline, and a name pill. */
export declare function AgentCursor(props: AgentCursorProps): React.ReactElement;
export declare namespace AgentCursor {
  /** Whether a cursor element's tag, drawn at its end, would cross its positioned container's edge on that side (what `tagSide="auto"` reads): `null` when it cannot be told (no element, no positioned container, no width). */
  function tagCrosses(el: Element | null | undefined): boolean | null;
}

export interface SelectionFrameProps extends NuiCommonProps {
  /** Width in px (24 to 4000). Default 320 when the frame has no children; otherwise it fits its children. */
  width?: NuiNumberish;
  /** Height in px (24 to 4000). Default 200 when the frame has no children. */
  height?: NuiNumberish;
  /** `box` (default): the frame round a selection. `connector`: a selected line from `x1`, `y1` to `x2`, `y2` in canvas pixels, a 1px `selection` line with a 10 handle on each end and an 8 dot on its middle, placed absolutely as a Connector places itself (the board parts' SelectionBox `kind="connector"`). With `connector` only `x1` to `y2`, `handles`, `label` (its accessible name) and the common props are read. */
  kind?: 'box' | 'connector';
  /** With `kind="connector"`: the start, in canvas pixels. Default 0, 0. */
  x1?: NuiNumberish;
  y1?: NuiNumberish;
  /** With `kind="connector"`: the end, in canvas pixels. Default 160, 96. */
  x2?: NuiNumberish;
  y2?: NuiNumberish;
  /** The size pill under the frame, centered `space-1-5` (6) below it in the label's look: `true` writes the width and height ("320 × 200"), text is drawn as given (one line, at most 40 characters). Also read after the frame's name. Not drawn on a marquee, or with `true` when the frame has no size. */
  sizeLabel?: NuiBool | string;
  /** A `selection` pill 24 high (words in `selection-foreground`) above the top-left corner, 6 (`space-1-5`) clear of the frame, as the screens are placed, such as "3 items". Also the frame's accessible name and the pill's title, read through elements too (a label slot's chip), `aria-hidden` parts left out. Leave 32 above the frame for it. Not drawn on a marquee. */
  label?: React.ReactNode;
  /** Left in canvas pixels; with `x` or `y` the frame is absolutely positioned. Notorious addition to the contract. */
  x?: NuiNumberish;
  /** Top in canvas pixels. Notorious addition to the contract. */
  y?: NuiNumberish;
  /** Draws the resize handles: four 10 (`space-2-5`) white circles (`selection-handle`, a 1px `handle-stroke` edge) centered on the corners of the line, as every selected item draws its own. `false` draws the line alone (a locked group). Default `true`. */
  handles?: NuiBool;
  /** Draws the four connection dots, 6 (`space-1-5`) circles in `selection`, `space-4` (16) outside the middle of each edge (the 16 the screens were placed with), where a person drags a new connector from. Notorious addition. Default `false`. */
  connectDots?: NuiBool;
  /** Draws the rotate glyph (`rotate-ccw`, 14) off the bottom-start corner, where a person drags to turn the selection. Notorious addition. Default `false`. */
  rotatable?: NuiBool;
  /** The rubber band of a drag selection in progress: `selection-soft` at 60% inside a 1px `selection` line, no label, handles, dots, rotate glyph or children, `aria-hidden`, and it lets the pointer through. At least 1 by 1. Default `false`. */
  marquee?: NuiBool;
  /** The selected items, laid out inside an 8px inset (in flow, or absolutely positioned). Not drawn on a marquee. */
  children?: React.ReactNode;
}
/** A 1px `selection` rectangle with four 10 white circle corner handles around a multi-selection on the canvas, optionally with connection dots and a rotate glyph; with `marquee` it is the drag-select rubber band. It draws no halo: the items inside carry their own. */
export declare function SelectionFrame(props: SelectionFrameProps): React.ReactElement;

export interface ZoomControlProps extends NuiCommonProps {
  /** The root element's id. The level button carries `<id>-level` (drop 4, `Nui.utils.partId`), so a mockup anchors the zoom menu to it by id. An id with a space, markup characters, a character that draws nothing or reorders text, or more than 200 characters gives the level no id. */
  id?: string;
  /** The zoom level in percent: a number, `"100"` or `"100%"`. Drawn rounded, between 1% and 100,000%, grouped (`"1,234%"`); anything that is not a level (`NaN`, a word, an object) reads 100. Default `100`. */
  level?: NuiNumberish;
  /** The smallest level: at or below it Zoom out is disabled. Not a level: no limit. */
  min?: NuiNumberish;
  /** The largest level: at or above it Zoom in is disabled. Not a level: no limit. */
  max?: NuiNumberish;
  /** The level alone, without zoom out and zoom in (a short window, a read-only board). Default `false`. */
  compact?: NuiBool;
  /** The level's menu is open: the level button is `aria-expanded` with its pressed look, and `menu` is drawn; with no `menu`, the kit's zoom menu (the board parts' BoardZoom `menuOpen`). Default `false`. */
  open?: NuiBool;
  /** The kit's zoom menu takes focus when it opens. Default `false`, so a mockup's open menu keeps the page's focus. */
  autoFocus?: NuiBool;
  /** A level row of the kit's zoom menu was chosen: 50, 100 or 200. Zoom in, Zoom out and Fit to screen report to `onZoomIn`, `onZoomOut` and `onFit`. */
  onZoomTo?: (level: number) => void;
  /** The kit's zoom menu asked to close (Escape, Tab or a choice). */
  onMenuClose?: () => void;
  /** The app's zoom menu, drawn while `open`, end-aligned at `z-popover`: `space-2` above the `card` (it sits at the bottom of the board), `space-2` below the others. A Menu given an `anchor` places itself instead. Absent while `open`: the kit's zoom menu of Zoom in, Zoom out, Fit to screen, then Zoom to 50%, 100% and 200%, the level's row checked. */
  menu?: React.ReactNode;
  /** `card` is the floating chrome's bottom-end panel (decision 4i, the reference whiteboard's layout): Fit to screen, Zoom out, the level, Zoom in and Help in one `card` Toolbar. `surface` is ref5's three-part zoom group (`glass-strong`, hairline, `shadow-card`); `glass` floats like the old tool rail. Default `'card'`. */
  variant?: 'card' | 'surface' | 'glass';
  /** Tool size: `default` tools are 36 (`control-md`), each with a 40 target, in a 44 card (232 wide with Fit and Help) or a 46 bar; `sm` tools are 32 (`control-sm`) in a 42 bar. Default `'default'` on the card, `'sm'` on the others. */
  size?: 'default' | 'sm';
  /** Draws Fit to screen (`fit`, Shift 1) first. Never drawn while `compact`. Default `true` on the card, `false` on the others. */
  fit?: NuiBool;
  /** Draws Help (`circle-help`, a menu opener) last. Never drawn while `compact`. Default `true` on the card, `false` on the others. */
  help?: NuiBool;
  /** The Help menu is open: the Help button is `aria-expanded` with its pressed look. The app draws the menu, anchored to the opener `onHelp` passed. Default `false`. */
  helpOpen?: NuiBool;
  /** Fit to screen was pressed. */
  onFit?: () => void;
  /** Help was pressed, with the Help button (or `null` when the press has no element), so the app opens its help menu anchored to it. */
  onHelp?: (opener: HTMLElement | null) => void;
  /** Accessible name of the toolbar. Blank reads the default. Default `'Zoom'`. */
  label?: string;
  /** The Minimap toggle (drop 4 item 12; the board parts' BoardZoom `minimap`): `true` or `false` draws a `map` toggle (v23 leftovers; it drew `layout-dashboard` before) at the zoom card's end after a rule (the reference whiteboard's layout), pressed while the minimap shows; `true` also draws the Minimap `space-2` above the card, end edges level, and `'empty'` draws it for an empty board. Absent: no toggle, the zoom card alone, as before. Never drawn while `compact`. With an `id`, the toggle is `<id>-minimap`. */
  minimap?: NuiBool | 'empty';
  /** `false` draws no Minimap toggle and no rule after Help, so the card holds only its five tools (238 by 48, ADR-0462 amendment, pending upstream); the Minimap above still draws while `minimap` shows it. Default `true`. */
  minimapToggle?: NuiBool;
  /** The minimap drawn in the default Minimap's place while `minimap` shows it (a Minimap with the board's own blocks, or an import that draws its own). Also filled from a child: a `Nui.Slot` with `name="map"`, or a child carrying `slot="map"`. */
  map?: React.ReactNode;
  /** The toggle's and the default Minimap's name. Default `'Minimap'`. */
  minimapLabel?: string;
  /** The toggle was pressed, with whether the minimap should now show and the toggle. */
  onMinimap?: (show: boolean, opener: HTMLElement | null) => void;
  /** How the zoom keys are announced: Ctrl + and Ctrl - on `windows`, ⌘ on `macos`. Default `'windows'`. */
  platform?: Platform;
  /** Zoom in was pressed. */
  onZoomIn?: () => void;
  /** Zoom out was pressed. */
  onZoomOut?: () => void;
  /** The level was pressed, with the level drawn and the level button (or `null` when the press has no element), so the app opens its zoom menu anchored to it: `<Menu anchor={opener} placement="bottom-end">`. */
  onLevel?: (level: number, opener: HTMLElement | null) => void;
}
/** The board's zoom. The `card` (the default): Fit to screen, zoom out, the level as a button that opens the app's zoom menu, zoom in and Help, as one card Toolbar of default ToolbarButtons, 232 by 44; with `minimap`, the Minimap toggle's own card before it and the Minimap above. `surface` and `glass`: zoom out, the level and zoom in as sm tools, 154 by 42. Compact shows the level only. BoardView draws one in its zoom slot by default. */
export declare function ZoomControl(props: ZoomControlProps): React.ReactElement;
export declare namespace ZoomControl {
  /** The level as ZoomControl writes it: `level(1234)` is `"1,234%"`, `level(NaN)` is `"100%"`. */
  function level(v: unknown): string;
}

/** A panel BoardActions toggles. */
export type NuiBoardPanel = 'activity' | 'history' | 'inspector' | 'thread';

export interface BoardActionsProps extends NuiCommonProps {
  /** The root element's id. With one, the parts carry `<id>-people`, `<id>-activity`, `<id>-history`, `<id>-inspector` and `<id>-thread` (`Nui.utils.partId`), so a mockup anchors a panel or a list to one by id. */
  id?: string;
  /** Who is on the board, as AvatarStack reads it (`"Sam:blue|Board agent:signal"`, a JSON array or records). Nobody draws no stack and no rule. */
  people?: AvatarStackProps['people'];
  /** Avatars drawn before "+N". Default 3. */
  max?: NuiNumberish;
  /** The open panel: its toggle is pressed (`selection-soft`, `aria-pressed="true"`). Any other value presses none. */
  panel?: NuiBoardPanel | string;
  /** The toggles drawn, in order: their names (`"thread|activity"`, a JSON array or an array), each once, drawn as given (a list naming `thread` draws Thread whatever `agents` says). Default Activity, History and Inspector, and Thread after them once `agents` is set. Wins over `views`. */
  panels?: NuiBoardPanel[] | string;
  /** The same list under SidePanel's name (`views`), read when `panels` is absent or empty. */
  views?: NuiBoardPanel[] | string;
  /** An agent is set up (the board agent, or another agent or a model is added): the default toggles include Thread. Default `false`: no agents until one is set up, the one rule SidePanel's default views follow too. Read as every kit flag is; when absent or blank, the deprecated `ai` decides. The root carries `data-agents="none"` (and `data-ai="none"`, for hosts that styled the old name) without it. */
  agents?: NuiBool;
  /** @deprecated Use `agents`, the reader-facing name of the same flag; read only when `agents` is absent or blank (spaces only count as blank), trimmed and in any case. */
  ai?: NuiBool;
  /** The group's accessible name (`role="toolbar"`). Default `'Board panels'`. */
  label?: string;
  /** How shortcuts are written. Default `'windows'`. */
  platform?: Platform;
  /** A toggle was pressed, with its panel, whether that panel should now be open, and the button. */
  onPanel?: (panel: NuiBoardPanel, open: boolean, opener: HTMLElement | null) => void;
  /** The stack was pressed (who's here), with the stack's button. Without it the stack is not a button. */
  onPeople?: (opener: HTMLElement | null) => void;
  /** The host's own extra ToolbarButtons, after the toggles. */
  children?: React.ReactNode;
}
/** The board's top end group (the board parts map, drop 4 item 14): who's here as an AvatarStack, a rule, then the panel toggles for Activity, Board history and Inspector, and Thread once an agent is set up (`agents`), with the open one pressed, in one card Toolbar 44 high. It has no button for inviting people. Holds no state. */
export declare function BoardActions(props: BoardActionsProps): React.ReactElement;
export declare namespace BoardActions {
  /** The default toggles, as fresh records: all four, or with `agents` `false` the three drawn before an agent is set up. */
  function panels(agents?: boolean): Array<{ id: NuiBoardPanel; icon: string; label: string }>;
}

export interface BoardViewProps extends NuiCommonProps {
  /** The canvas region's name ("Planning board"). Default `'Board'`. */
  label?: string;
  /** Id of the canvas region. */
  canvasId?: string;
  /** The canvas items, placed by the screen. At most 10,000 are drawn. */
  children?: React.ReactNode;
  /** Which chrome the board wears. `floating` (the default from drop 4, the reference whiteboard's board): the canvas runs full bleed on `canvas-floating`, and every control floats on it as its own card panel, `space-3` in from the edges; the zoom card and the minimap stack at the bottom end, and the panel lies over the board's end edge at every width. `lifted` keeps drop 2's layout: the board lifted on a radius-xl card with a hairline, the zoom group at the top end, the minimap at the bottom end, and the panel docked beside the board from `bp-inspector-dock`. Default `'floating'`. */
  chrome?: 'floating' | 'lifted';
  /** The canvas's background. `lines` is a light square grid in `canvas-grid`, 100 apart at 100% (`dot-gap` × 5), scaling with `zoomLevel` and fading out between 25% and 12.5%; `dots` is the dot grid; `none` is the plain canvas. Default `'lines'` on the floating chrome, `'dots'` on the lifted one. */
  grid?: 'lines' | 'dots' | 'none';
  /** A board bar a host floats on the canvas (a BoardBar with `placement="canvas"`), a card panel at the top start. Empty by default: since drop 4b the title bar carries the board's path (TitleBar `nav="path"`), so the floating chrome draws no board pill. When given, the tool rail starts below it. */
  bar?: React.ReactNode;
  /** The tool rail (a ToolRail, or a vertical Toolbar), at the start, centered top to bottom. */
  tools?: React.ReactNode;
  /** The zoom group: in the floating chrome at the bottom end, under the minimap; in the lifted chrome at the top end. Absent (`undefined` or `null`), BoardView draws its default control there, a ZoomControl at `zoomLevel`, unless `controls` is `false`; any value given, a blank one too, is the screen's own. */
  zoom?: React.ReactNode;
  /** Draws the default floating controls in their slots when the screen leaves them absent: the ZoomControl in `zoom`. `false` draws only the slots given. Default `true`. */
  controls?: NuiBool;
  /** The default ZoomControl's level in percent, and the zoom the line grid is drawn at. Default `100`. */
  zoomLevel?: NuiNumberish;
  /** The default ZoomControl was pressed: `'out'`, `'in'`, or `'menu'` for the level, with the level button as `opener` (or `null`), so the app opens its zoom menu anchored to it (`<Menu anchor={opener} placement="bottom-end">`); on the floating chrome's card also `'fit'` (Fit to screen) and `'help'` (with the Help button as `opener`). */
  onZoom?: (action: 'in' | 'out' | 'menu' | 'fit' | 'help', opener?: HTMLElement | null) => void;
  /** Extra canvas items the app places beside the floating controls: an import's drop target, the placeholder of a file being read. A layer over the canvas items and the preview and under every control, each item placed by the app in canvas pixels; the layer lets the pointer through and the items take it. At most 10,000 are drawn. */
  items?: React.ReactNode;
  /** Who's here (AvatarStack `glass`, 28, `max` 3), at the top end (before the zoom group in the lifted chrome, `space-2` apart). */
  presence?: React.ReactNode;
  /** The Minimap, at the bottom end (over the zoom card in the floating chrome, `space-2` apart). Hidden below `bp-sidebar-full` (1024). */
  minimap?: React.ReactNode;
  /** The AskBar, at the bottom center. Not drawn while `prompt`, `timeline` or `message` is set. */
  ask?: React.ReactNode;
  /** The PromptBox, centered both ways (an empty board). */
  prompt?: React.ReactNode;
  /** Banners at the top center, `space-2` apart. */
  banners?: React.ReactNode;
  /** The FindBar, at the top center under any banners. */
  find?: React.ReactNode;
  /** The ReplayTimeline, in the Ask bar's place. */
  timeline?: React.ReactNode;
  /** Toasts, at the bottom start beside the rail, stacked upward `space-2` apart. */
  toasts?: React.ReactNode;
  /** Replaces the canvas and every floating control, the panel too: an EmptyState for a deleted or refused board. */
  message?: React.ReactNode;
  /** Opening: the board's saved preview image over the dots and under every slot until the host clears it, no spinner; the canvas is `aria-busy` meanwhile. ImageCard's `src` rule: a script or non-image data URL draws nothing. */
  preview?: string;
  /** The right panel (a SidePanel): in the floating chrome a card over the board's end edge at every width; in the lifted chrome docked beside the board at or above `bp-inspector-dock` (1232), over the board's end edge below it. */
  panel?: React.ReactNode;
  /** The panel's width in px, 400 to 560 (`NaN`, a word or `Infinity` read 400), so the floating controls make room. When not given, a panel drawn over the board is measured once on screen (a thread at `panel-width-wide`, 480), and a server render reads `inspector-width` (400). */
  panelWidth?: NuiNumberish;
  /** Viewing the past: the canvas is `aria-readonly` and takes the default pointer. */
  readOnly?: NuiBool;
}
/** The board screen's layout: the canvas region (full bleed by default, or lifted), the places for every floating control, and the right panel over it or beside it. It draws no control of its own but the default ZoomControl. */
export declare function BoardView(props: BoardViewProps): React.ReactElement;
export declare namespace BoardView {
  /** Where the top column goes between an end group (who's here, and the zoom group when lifted) of `groupWidth` px and a start group (the board bar) of `startWidth` px on a board of `boardWidth` px, with `panelWidth` px taken by a panel over the board (its width and the panel gap). `tokens.s4` is the chrome's inset (16 lifted, 12 floating). `reserve` > 0: both reserves grow to it; `below`: the column drops under the groups' row; neither: the stylesheet's reserves. Non-finite or negative input reads as neither. */
  function topPlace(boardWidth: number, groupWidth: number, panelWidth: number, tokens: { s2: number; s4: number; minimap: number; find: number }, startWidth?: number): { reserve: number; below: boolean };
  /** The line grid at a zoom level, read as ZoomControl reads it (rounded to a whole percent, 1% at the least): `scale` is the level over 100, `fade` how much of the line shows in whole percent (100 at 25% and above, 0 at 12.5% and below, straight in between). `gridAt(50)` is `{ scale: 0.5, fade: 100 }`; anything that is not a level reads 100%. */
  function gridAt(level: unknown): { scale: number; fade: number };
}

/** One tool of a ToolRail: its id (letters, digits, `-` and `_`, starting with a letter, at most 32, never a name `Object.prototype` carries), kit icon, words, shortcut, and whether it opens a flyout of kinds. */
export type NuiRailTool = { id: string; icon: string; label: string; kbd: string; flyout: boolean };

export interface ToolRailProps extends NuiCommonProps {
  /** The current tool's id: drawn on `selection-soft` with its glyph in `selection`, and `aria-pressed`. An id that is not a valid tool id selects nothing. Default `'select'`. */
  tool?: string;
  /** The tools, in order: ids (`"select|note|frame"`, a JSON array or a list) or records `{ id, icon, label, kbd, flyout }`; a known id (the defaults, and `hand`, `image` and `link`, `ToolRail.known()`) lends its icon, words and key, and a record's own fields win. Invalid and repeated ids are dropped, at most 24 are drawn. Default the eleven of `ToolRail.tools()`, with the chosen keys: Select V, Note D, Sticky note N, Text T, Shapes S, Connector L, Pen P, Frame F, Table, Mind map M, Comment C. */
  tools?: Array<string | Partial<NuiRailTool>> | string;
  /** The tool whose flyout is open: its button is `aria-expanded` with its pressed look. The app draws the flyout (or names it with `flyout`). */
  openTool?: string;
  /** The flyout the rail draws open beside its tool (the board parts' BoardRail `flyout`): `sticky` (the sticky colors as swatches), `shapes`, `pen`, `frame` or `frames` (the frame sizes), `blocks` or `more` (the + and its blocks). It marks its tool open, and the ToolFlyout finds that tool's button after layout (pending until then). Ignored when its tool is not drawn, and on a read-only rail. */
  flyout?: 'sticky' | 'shapes' | 'pen' | 'frame' | 'frames' | 'blocks' | 'more';
  /** The current item of the drawn flyout (`'rectangle'`, `'yellow-light'`). */
  flyoutValue?: string;
  /** The drawn flyout's sections, in place of its preset. */
  flyoutSections?: ToolFlyoutProps['sections'];
  /** The drawn flyout's accessible name. Default the preset's ("Shapes", "Sticky note colors"). */
  flyoutLabel?: string;
  /** The drawn flyout takes focus when it mounts. Default `false`, so a mockup keeps the page's focus. */
  autoFocus?: NuiBool;
  /** An item of the drawn flyout was chosen, with its id and the flyout's preset name. */
  onFlyoutSelect?: (id: string, flyout: string) => void;
  /** Escape in the drawn flyout, with its preset name. */
  onFlyoutClose?: (flyout: string) => void;
  /** A viewer's rail (the board parts' `readOnly`): Select and Hand only, whatever `tools` says; no +, no Undo and Redo, no flyout, and no Ask an agent unless `ask` is given true. A current tool other than those reads Select. Default `false`. */
  readOnly?: NuiBool;
  /** The short window's rail (the board parts' `compact`): 36 tools with 20 glyphs, a 40 Ask an agent, panels `space-1-5` apart. Default `false`. */
  compact?: NuiBool;
  /** Draws the + (More tools) last in the tool panel. Default `true`. */
  more?: NuiBool;
  /** The +'s name, for a host that renames it ("Templates", "Add"). Default `'More tools'`. */
  moreLabel?: string;
  /** The More tools menu is open. */
  moreOpen?: NuiBool;
  /** Draws the round 48 Ask an agent button (`control-xl`, the `assistant` mark at 24 on `signal`) above the tool panel. Default `true`. */
  ask?: NuiBool;
  /** Accessible name of the Ask an agent button. Default `'Ask an agent'`. */
  askLabel?: string;
  /** The Ask an agent shortcut, set as the button's `aria-keyshortcuts`. `''` or a word that is not a key sets none. Default `'Mod J'`. */
  askKbd?: string;
  /** The assistant is open: a `card` ring and a `signal` ring around the Ask an agent button, and `aria-pressed`. Given at all, it sets `aria-pressed`. */
  askActive?: NuiBool;
  /** Draws the separate Undo and Redo panel under the tool panel. Default `true`. */
  undo?: NuiBool;
  /** Undo is possible. `false` disables it. Default `true`. */
  canUndo?: NuiBool;
  /** Redo is possible. `false` disables it. Default `true`. */
  canRedo?: NuiBool;
  /** The step Undo would take, as its tooltip and name read it: `"Add a block"` reads "Undo Add a block". At most 80 characters; plain text. While Undo is disabled its reason reads instead (#1738 amendment). */
  undoStep?: string;
  /** The step Redo would take: `"Add a block"` reads "Redo Add a block" (#1738 amendment). */
  redoStep?: string;
  /** Why Undo is off, read while `canUndo` is false. Default `'Nothing to undo'` (#1738 amendment). */
  undoDisabledReason?: string;
  /** Why Redo is off, read while `canRedo` is false. Default `'Nothing to redo'` (#1738 amendment). */
  redoDisabledReason?: string;
  /** The key Undo is run by, as the host's key map says it (`"Ctrl Z"`), for its tooltip and `aria-keyshortcuts`. At most 40 characters; plain text. Default `Mod Z` (#1715 amendment). */
  undoKbd?: string;
  /** The key Redo is run by, as the host's key map says it (`"Ctrl Shift Z"`). Default `Ctrl Y` (`Mod Shift Z` on macOS) (#1715 amendment). */
  redoKbd?: string;
  /** How the shortcuts are written: Redo is Ctrl Y on `windows`, ⌘ ⇧ Z on `macos`. Default `'windows'`. */
  platform?: Platform;
  /** Accessible name of the rail and its tool panel. Default `'Tools'`. */
  label?: string;
  /** The rail's id. With one, the parts carry `<id>-tool-<tool id in lower case>` (`rail-tool-mindmap`), `<id>-more`, `<id>-ask`, `<id>-undo` and `<id>-redo` (`Nui.utils.partId`), so a host anchors its own flyout or menu by id. */
  id?: string;
  /** A tool was pressed, with its id and the button (or `null`), so the flyout of a tool that has one can anchor to it. */
  onTool?: (id: string, opener: HTMLElement | null) => void;
  /** Ask an agent was pressed, with the button. */
  onAsk?: (opener: HTMLElement | null) => void;
  /** The + was pressed, with the button. */
  onMore?: (opener: HTMLElement | null) => void;
  /** Undo was pressed. */
  onUndo?: () => void;
  /** Redo was pressed. */
  onRedo?: () => void;
  /** The host's own extra ToolbarButtons, drawn after the tools and before the +. */
  children?: React.ReactNode;
}
/** The reference whiteboard's left tool rail in the Notorious design, over Toolbar: the round Ask an agent button, the main card panel of 40 tools with 24 glyphs, 44 apart and 48 across, and a separate Undo and Redo panel, `space-2` apart, as a `role="group"`. It holds no state: the host names the current tool and hears every press. */
export declare function ToolRail(props: ToolRailProps): React.ReactElement;
export declare namespace ToolRail {
  /** The default tools, as fresh records. */
  function tools(): NuiRailTool[];
  /** Every tool id the rail knows: the defaults, then Hand H, Image and Link, as fresh records. */
  function known(): NuiRailTool[];
  /** The names `flyout` takes, each with the ToolFlyout preset it draws. */
  function flyouts(): Record<string, string>;
}

/** How a placed panel is positioned: `fixed`, against an anchor in viewport pixels (an element, its id, or a rect); `absolute`, against a rect in its positioned parent's pixels (a board's canvas layer). */
export type NuiPlacementStrategy = 'fixed' | 'absolute';

/** One item of a ToolFlyout section: a plain id string, or a record. */
export type NuiFlyoutItem = string | {
  /** Letters, digits and `. _ : -`, a letter or digit first, at most 64, never a name `Object.prototype` carries. Each id is read once in the flyout. */
  id: string;
  /** A kit icon, or a drawn glyph: `glyph:line`, `glyph:arrow`, `glyph:elbow`, `glyph:block-arrow`, `glyph:rectangle`, `glyph:rounded`, `glyph:oval`, `glyph:rhombus`, `glyph:triangle`, `glyph:divider` and the frame presets `glyph:frame-custom`, `-a4`, `-letter`, `-16-9`, `-4-3`, `-1-1`, `-mobile`, `-tablet`, `-desktop`. */
  icon?: string;
  /** The words. Default the id. */
  label?: string;
  /** The shortcut a list row shows at its end, written the Windows way (`"R"`, `"Mod D"`). */
  kbd?: string;
  /** A list row's trailing words in the shortcut's place, muted ("Coming later"), also its `aria-description`. One line, at most 40 characters. */
  hint?: string;
  /** In a `swatches` section, the item's color (`NuiColorValue`, not `'none'`); the id is used when it names one. An item with no color it can draw is dropped. Its words default to the color's name. */
  color?: string;
  /** Draws the item in disabled text and skips it with the arrow keys. */
  disabled?: NuiBool;
};
/** One section of a ToolFlyout. */
export interface NuiFlyoutSection {
  /** `tiles`: icon over caption, three to a row (the frame presets). `list`: rows of an icon, a label and a right-aligned shortcut or hint (the shapes). `swatches`: 28 round color swatches in 40 cells, five to a row (the sticky colors). Default `'list'`. */
  kind?: 'list' | 'tiles' | 'swatches';
  /** The section's name: its group's accessible name and a small caption above it. */
  label?: string;
  /** Its items. A section with no valid item is dropped. */
  items: NuiFlyoutItem[] | string;
  /** A `swatches` section's columns, which the arrow keys step down by: a whole number from 1 to 8; five when left out. The look is the sheet's (#1800 amendment). */
  cols?: number;
}

export interface ToolFlyoutProps extends NuiCommonProps {
  /** The sections, split by rules: an array (or its JSON) of `{ kind, label, items }`. At most 16 sections and 64 items; ids repeated across sections are read once. Start from `ToolFlyout.presets.shapes()`, `.frame()` or `.pen()`. */
  sections?: NuiFlyoutSection[] | string;
  /** The current item's id: drawn on `selection-soft` with its icon and words in `selection`, `aria-checked="true"`, and the item focus starts on. */
  value?: string;
  /** The flyout's accessible name (`role="menu"`). Default `'Tools'`. */
  label?: string;
  /** How shortcuts are written and announced. Default `'windows'`. */
  platform?: Platform;
  /** The tool it opens from (the `opener` ToolRail's `onTool` passes), its id, or a rect. The flyout is placed right-start beside it, `space-2` from it, flipped to the left and kept `space-2` inside the viewport (U.place). Without an anchor it draws in place. Escape returns focus to an element anchor. An id (or element) is found after layout and kept found, with `strategy="fixed"`; until then it draws nothing (`data-anchor-state="pending"`). */
  anchor?: NuiAnchor | null;
  /** What a rect anchor is measured from (drop 4): `'parent'`, the overlay's nearest ancestor that draws a box (a canvas host is passed over: the canvas's `sc-host-x` wrapper, drawn `display: contents` or as a box, and `sc-if`, `sc-for`, `dc-import` and `x-import`), or an element's id, so a static mockup can place it inside its artboard rather than the window. The rect's `x` and `y` are then from the frame's inside top-left corner; it follows the frame when the frame moves, and draws nothing until the frame is laid out. Absent, `'viewport'` or anything else: the viewport, as before. Ignored for an element or an id anchor. */
  anchorFrame?: NuiAnchorFrame;
  /** `fixed` (default) or `absolute`. */
  strategy?: NuiPlacementStrategy;
  /** The viewport `{ width, height }` to keep inside, when not the window's (or, absolute, the parent's). */
  viewport?: { width: number; height: number } | null;
  /** Moves focus to the current item (else the first) when the flyout mounts. Default `true`. */
  autoFocus?: NuiBool;
  /** An item was chosen (a press, Enter or Space), with its id. */
  onSelect?: (id: string) => void;
  /** Escape was pressed: the host closes the flyout; focus has gone back to the tool. */
  onClose?: () => void;
  /** Extra content under the sections (a host's note). */
  children?: React.ReactNode;
}
/** The flyout a rail tool opens (decision 4c): a card panel beside its tool holding sections of tiles or rows split by rules, the current item on `selection-soft`. A flyout of rows only sizes to its widest row, from 216 up to `menu-width` (280); one with tiles or swatches is 216. Arrow keys move between the items (by three down a tile column), Enter or Space choose one, Escape goes back to the tool. Holds no state. */
export declare function ToolFlyout(props: ToolFlyoutProps): React.ReactElement;
export declare namespace ToolFlyout {
  /** Section builders the app starts from. */
  const presets: {
    /** Line, Arrow, Elbow arrow, Block arrow; Rectangle R, Oval O, Rhombus, Triangle, Divider; More shapes. Line takes no key: L is the rail's Connector. */
    shapes(): NuiFlyoutSection[];
    /** The Sticky note tool's ten light colors as swatches, ids `yellow-light` to `gray-light`. */
    sticky(): NuiFlyoutSection[];
    /** The + (More tools): Image, Link, Video, Table, Mind map; then Kanban and Timeline, disabled, with the hint "Coming later". */
    blocks(): NuiFlyoutSection[];
    /** Tiles: Custom, A4, Letter, 16:9, 4:3, 1:1, Mobile, Tablet, Desktop. */
    frame(): NuiFlyoutSection[];
    /** Pen P, Highlighter, Eraser. */
    pen(): NuiFlyoutSection[];
  };
  /** The arrow-key rule: the index focus moves to from `at` among `count` items, each item's `cols` (1 for a row, 3 for a tile, 5 for a swatch), or -1. */
  function step(key: string, at: number, count: number, cols?: number[], rtl?: boolean): number;
  /** The names after `glyph:` the kit draws. */
  function glyphs(): string[];
  /** How sections are sized, read as the flyout reads them (v23 leftovers item 1): `'list'` when every section is rows (the flyout grows from 216 to `menu-width`, 280, so a row with a trailing hint keeps its label), `'grid'` when one is tiles or swatches (216), `''` with none (a host's content keeps 216). The root carries it as `data-layout`. */
  function layout(sections: ToolFlyoutProps['sections'] | unknown): 'list' | 'grid' | '';
  /** A row's trailing hint as the flyout draws it: plain text (direction controls removed, '' when nothing visible), at most 40 characters, never splitting a surrogate pair. */
  function hint(text: unknown): string;
}

/** A color a person picks: a palette token name (`'palette-red'`, drawn `var(--palette-red)`, following the theme), a hex color (`'#ff8800'`), or `'none'`. Anything else (a word, `url()`, an expression) is no color. */
export type NuiColorValue = 'none' | `palette-${string}` | `#${string}`;

/** One item of a ContextToolbar group. */
export interface NuiContextItem {
  /** Letters, digits and `. _ : -`, a letter or digit first, at most 64, never a name `Object.prototype` carries; each once in the bar. It is what `onAction` reports. */
  id: string;
  /** What the cell is (default `button`):
   * `blockType` the block's icon alone, as on the reference whiteboard (opens a Menu of `options` to change type; `aria-haspopup` says so, no chevron is drawn);
   * `font` a family name alone (opens a Menu of `options`);
   * `fontSize` the value ("Auto" or a number) with up and down steppers;
   * `button` an icon (or words) that reports `value` (else `true`);
   * `toggle` on or off (`pressed`), reporting the opposite, or with two or more `options` stepping through them;
   * `dropdown` a plain dropdown (Align): the current option's icon alone, or its words and a chevron when there is no icon, opening a Menu of `options`, the current one checked, reporting the option chosen;
   * `field` a text field 128 wide (a frame's name): reports each change with the text, and Enter again; `placeholder` its empty words;
   * `textColor` an A over a bar of the color; `highlight` a pen over a bar of the color;
   * `color` a solid disc of the fill; `borderColor` a hollow ring (a donut, `stroke-ring` wide) of the border color, as the reference whiteboard draws them; No color is the slashed swatch (each opens the kit's StylePopover at its color: a fill on Opacity, Brand colors and the color grid, a border on its line style, Thickness and Opacity over them, unless the `menu` slot holds the app's own; the popover reports the whole style, `{ line, thickness, opacity, color }`);
   * `stroke` a short thickness slider, 1 to 24, reporting the number;
   * `size` S, M or L (opens a Menu);
   * `tags`, `reaction`, `comment`; `lock` a padlock toggle;
   * `ai` (or `agent`, the same cell) Ask an agent, the assistant's plain mark at 24 in the cell's color (no filled square behind it); the presets draw it in a group of its own only with `agents`;
   * `menu` More (three dots), the block's context menu and the folded groups. */
  kind?: 'blockType' | 'font' | 'fontSize' | 'button' | 'toggle' | 'dropdown' | 'field' | 'textColor' | 'highlight' | 'color' | 'borderColor' | 'stroke' | 'size' | 'tags' | 'reaction' | 'comment' | 'lock' | 'ai' | 'agent' | 'menu';
  /** A kit icon or a `glyph:` name. Each kind has a default. */
  icon?: string;
  /** The cell's accessible name (and its words, for a `button` with no icon). Each kind has a default ("Color", "More"). */
  label?: string;
  /** The current value: a font family, a font size (a number, or "Auto"), a color (`NuiColorValue`), a thickness, a size letter, a toggle's current option, or what a `button` reports. */
  value?: string | number;
  /** A `toggle` or `lock` is on: `aria-pressed="true"` and the selection look. */
  pressed?: NuiBool;
  /** Disables the cell. */
  disabled?: NuiBool;
  /** The rows of the item's Menu (`blockType`, `font`, `size`, `fontSize`, `dropdown`) or the steps of a `toggle`: strings or `NuiContextOption` records, at most 50. */
  options?: Array<string | NuiContextOption> | string;
  /** The shortcut announced with the cell (`aria-keyshortcuts`), written the Windows way (`"Mod B"`). `lock` defaults to Mod Shift L. */
  shortcut?: string;
  /** For `fontSize`: the size "Auto" resolves to now, which the steppers step from. Default 14. */
  auto?: number;
  /** For a `button` with an icon: shows its words beside the icon (Frame size). Default `false`. */
  showLabel?: NuiBool;
  /** For a `field`: the words shown while it is empty. */
  placeholder?: string;
}
/** One row of a ContextToolbar item's Menu. */
export interface NuiContextOption {
  value: string;
  label?: string;
  icon?: string;
  /** A run of rows: a rule is drawn where the group changes (the Align dropdown's `'vertical'` rows after the three across). At most 40 characters. */
  group?: string;
  /** Checks the row besides the one the item's value names (the vertical alignment, in a dropdown whose value is the horizontal one). Only `true` counts. */
  checked?: boolean;
}
/** The state a preset builder reads. Absent, inherited or throwing fields give the defaults. */
export interface NuiContextPresetState {
  platform?: Platform;
  /** The block type's icon. */
  type?: string;
  /** The block types offered under the type item. Default Sticky note, Shape, Text, Note. */
  types?: Array<string | { value: string; label?: string; icon?: string }>;
  font?: string;
  fontSize?: number | 'Auto';
  auto?: number;
  bold?: NuiBool;
  align?: 'left' | 'center' | 'right';
  /** A sticky's or a shape's text, top to bottom (v23 leftovers item 3): checked among the Align dropdown's vertical rows, Top (`align-top`), Middle (`align-middle`) and Bottom (`align-bottom`). Default `'middle'`; anything else reads middle. */
  valign?: 'top' | 'middle' | 'bottom';
  link?: NuiBool;
  size?: 'S' | 'M' | 'L';
  color?: NuiColorValue;
  textColor?: NuiColorValue;
  highlight?: NuiColorValue;
  borderColor?: NuiColorValue;
  stroke?: number;
  /** The border's line style, which the border cell's StylePopover opens on (4b-12 review). The bar's own `line` wins. */
  line?: 'solid' | 'dashed' | 'dotted';
  /** The border's thickness, 1 to 12, which the border cell's StylePopover opens at. The bar's own `thickness` wins. */
  thickness?: number;
  /** The block's opacity in percent, which a fill or border StylePopover opens at. The bar's own `opacity` wins. */
  opacity?: number | string;
  locked?: NuiBool;
  /** A frame's name, in the frame preset's name field. */
  name?: string;
  /** Shows Ask an agent (in its own group between lock and More) where the block takes an agent's help. Default `false`: a board with no agent shows no agent button. */
  agents?: NuiBool;
}
/** What a value reported by `onAction` can be: `'open'` or `'close'` from a cell that opens something, a toggle's next state or step, a chosen option, a font size, a thickness, a field's text, a button's value, or the whole style from the kit's StylePopover. */
export type NuiContextValue = string | number | boolean | { line: string; thickness: number; opacity: number; color: string };

/** A selection's kind for ContextToolbar's `kind` (the board parts' names; `multi` is the `multiple` preset), or a preset's own name. */
export type NuiContextKind = 'note' | 'sticky' | 'shape' | 'connector' | 'text' | 'frame' | 'table' | 'image' | 'link' | 'multi' | 'multiple' | 'ink' | 'video' | 'mindMap';
/** A popup ContextToolbar's `open` names by what it is for: `color` (the color cell, else text color, else highlight), `fill` (the color cell), `border`, `align` or `turninto` (the block type). */
export type NuiContextOpen = 'color' | 'fill' | 'border' | 'align' | 'turninto';

export interface ContextToolbarProps extends NuiCommonProps {
  /** The groups, in order, split by full-height rules: an array (or its JSON) of groups, each an array of items (or `{ items }`). At most 16 groups and 64 items; repeated ids are read once; empty groups are dropped. Start from `ContextToolbar.presets`. When absent, `kind` names a preset, else the children are the bar's contents. */
  sections?: Array<NuiContextItem[] | { items: NuiContextItem[] }> | string;
  /** Shorthand for a preset (the board parts' ContextToolbar `kind`): with no `sections`, the bar is `ContextToolbar.presets[kind](state)`. Any case; an unknown kind draws the children. */
  kind?: NuiContextKind | string;
  /** The preset's state (an object or its JSON), read own fields only, at most 64, never `__proto__` or `constructor`. */
  state?: NuiContextPresetState | string;
  /** The selection's color as the board parts name it: a palette token, a hex color, or a tone word (`'yellow'`, the light palette color for a sticky). Used as the preset's `color` when `state` names none. */
  tone?: string;
  /** The preset's fill color (its `color` cell, drawn as a solid disc): a palette token name or a hex color, or `'none'` for the slashed swatch. Wins over `state.color` and `tone`; anything else is ignored. */
  fillColor?: NuiColorValue | string;
  /** The preset's border color (its `borderColor` cell, drawn as a hollow ring): a palette token name, a hex color or `'none'`. Wins over `state.borderColor`; anything else is ignored. */
  borderColor?: NuiColorValue | string;
  /** Shows the preset's Ask an agent button (the assistant's mark, named "Ask an agent") in a group of its own between lock and More. Wins over `state.agents`. Default `false`. */
  agents?: NuiBool;
  /** Draws a popup open by what it is for (the board parts' `open`): `color`, `fill`, `border`, `align` or `turninto`, anchored under its cell. `openId` wins. */
  open?: NuiContextOpen | string;
  /** The selection's box: an element, its id, or a rect (viewport pixels with `strategy="fixed"`, the parent's pixels with `absolute`). The bar is centered above it, `space-4` from it, flipped below it when the room above is short, and kept `space-2` inside the viewport. Without an anchor it draws in place. An id (or element) is found after layout and kept found, with `strategy="fixed"`; until then it draws nothing (`data-anchor-state="pending"`). */
  anchor?: NuiAnchor | null;
  /** What a rect anchor is measured from (drop 4): `'parent'`, the overlay's nearest ancestor that draws a box (a canvas host is passed over: the canvas's `sc-host-x` wrapper, drawn `display: contents` or as a box, and `sc-if`, `sc-for`, `dc-import` and `x-import`), or an element's id, so a static mockup can place it inside its artboard rather than the window. The rect's `x` and `y` are then from the frame's inside top-left corner; it follows the frame when the frame moves, and draws nothing until the frame is laid out. Absent, `'viewport'` or anything else: the viewport, as before. Ignored for an element or an id anchor. */
  anchorFrame?: NuiAnchorFrame;
  /** `fixed` (default) or `absolute`. */
  strategy?: NuiPlacementStrategy;
  /** The viewport `{ width, height }`: the bar stays inside it and, past its width less `space-2` each side, the trailing groups fold into More. Without it the window (fixed) or the parent (absolute) is measured on the client; a server render with none folds nothing. */
  viewport?: { width: number; height: number } | null;
  /** `'top'` (default) or `'bottom'`: the side tried first. */
  placement?: 'top' | 'bottom';
  /** The id of the cell whose popup is open: `aria-expanded="true"`, its pressed look, and its popup (the `menu` slot, else the kit's Menu of its options, or for More the folded items and `moreItems`) hung `space-2` under the bar at the cell's start. */
  openId?: string;
  /** The open cell's popup, the app's (a StylePopover for a color, a Menu). Also filled from a child: a `Nui.Slot` with `name="menu"`, or a child carrying `slot="menu"`. */
  menu?: React.ReactNode;
  /** The More menu's rows after the folded items, such as `Nui.Menu.presets.block(state)`. */
  moreItems?: NuiMenuItem[];
  /** The bar's accessible name (`role="toolbar"`). Default `'Selection tools'`. */
  label?: string;
  /** How shortcuts are announced. Default `'windows'`. */
  platform?: Platform;
  /** Every cell reports here: its id, the value (see `NuiContextValue`), and the pressed element, for an anchor. A folded item chosen in More reports as the cell would. Escape on an open popup reports `(openId, 'close')`. */
  onAction?: (id: string, value: NuiContextValue, opener: HTMLElement | null) => void;
  /** The opacity the kit's own StylePopover opens at, in percent (0 to 100 in steps of 10, `"60%"` reads 60; anything else reads 100; when absent, a kind's preset reads `state.opacity`), passed through so the host need not put its own popover in the `menu` slot (v23 leftovers item 2). The popover shows Opacity for a fill (`color`: Opacity over the colors) and a border (the line parts, Opacity, the colors); a text color or highlight shows the colors alone. */
  opacity?: number | string;
  /** The line style the border cell's StylePopover opens on: `solid`, `dashed` or `dotted` (anything else reads solid). When absent, a kind's preset reads `state.line`, so a dashed border opens on Dashed. A fill or a text color shows no line row and ignores it. */
  line?: 'solid' | 'dashed' | 'dotted' | string;
  /** The thickness the border cell's StylePopover opens at, 1 to 12 (clamped; anything that is not a number reads 2). When absent, a kind's preset reads `state.thickness`. */
  thickness?: number | string;
  /** The kit's own StylePopover changed: the whole style and the color cell's id. Called beside `onAction(id, style)`, never instead of it. */
  onChange?: (style: { line: 'solid' | 'dashed' | 'dotted'; thickness: number; opacity: number; color: string }, id: string) => void;
  /** The bar's own cells, when `sections` is absent (ToolbarButtons, rules). */
  children?: React.ReactNode;
}
/** The bar over a selection (decision 4d, the reference whiteboard parity 4b-12): a card bar 48 high of 40 cells in the reference whiteboard's groups (shape or type, font and size, text style, appearance, comment, lock, Ask an agent, More) split by rules that touch its top and bottom edges, placed against the selection's rect, `role="toolbar"` with arrow-key roving focus (a thickness slider keeps its own arrow keys). Holds no state and no block registry. */
export declare function ContextToolbar(props: ContextToolbarProps): React.ReactElement;
export declare namespace ContextToolbar {
  /** Section builders, one per block type, plain functions the app's block modules start from. */
  const presets: {
    sticky(state?: NuiContextPresetState): NuiContextItem[][];
    shape(state?: NuiContextPresetState): NuiContextItem[][];
    ink(state?: NuiContextPresetState): NuiContextItem[][];
    note(state?: NuiContextPresetState): NuiContextItem[][];
    frame(state?: NuiContextPresetState): NuiContextItem[][];
    table(state?: NuiContextPresetState): NuiContextItem[][];
    image(state?: NuiContextPresetState): NuiContextItem[][];
    link(state?: NuiContextPresetState): NuiContextItem[][];
    video(state?: NuiContextPresetState): NuiContextItem[][];
    mindMap(state?: NuiContextPresetState): NuiContextItem[][];
    connector(state?: NuiContextPresetState): NuiContextItem[][];
    text(state?: NuiContextPresetState): NuiContextItem[][];
    /** Only what applies to every selected item: color, create frame, lock, Ask an agent, More. */
    multiple(state?: NuiContextPresetState): NuiContextItem[][];
  };
  /** The placement rule: centered over `anchor`, `offset` (default `space-4`) from it, flipped, and kept `margin` (default `space-2`) inside `viewport`. null when the anchor is not a rect. */
  function place(anchor: NuiAnchor, size: { width: number; height: number }, viewport?: { width: number; height: number } | null, opts?: { offset?: number; margin?: number; placement?: 'top' | 'bottom' }): { left: number; top: number; side: 'top' | 'bottom'; flipped: boolean; clamped: boolean } | null;
  /** The fold rule: which groups (by ids) fit in `width` px, and which items fold into More. */
  function fold(sections: ContextToolbarProps['sections'], width?: number): { groups: string[][]; folded: string[]; width: number };
  /** The size a font stepper gives from `value` (a number or "Auto", which reads `auto`) one step up (`dir` 1) or down (-1) the scale 10, 12, 14, 18, 24, 36, 48, 64, 80, 144, 288. */
  function fontStep(value: number | string, dir: number, auto?: number): number;
  /** The item kinds. */
  function kinds(): string[];
}

export interface StylePopoverProps extends NuiCommonProps {
  /** The line style: a segmented row of three, the current on `accent` with its line in `selection` and `aria-pressed`. Default `'solid'`. */
  line?: 'solid' | 'dashed' | 'dotted';
  /** The thickness, 1 to 12 in whole steps. Default 2. */
  thickness?: number | string;
  /** The opacity in percent, 0 to 100 in steps of 10 (`"60%"` reads 60). Default 100. */
  opacity?: number | string;
  /** The current color, marked with a check. Default `'none'`. */
  color?: NuiColorValue | string;
  /** The All colors grid after No color: color values or `{ value, label }`, each once, at most 64. Default the 24 `palette-*` tokens (`StylePopover.palette()`). */
  palette?: Array<string | { value: string; label?: string }> | string;
  /** The brand colors under their heading, at most 16. None by default: the heading shows Add colors only. */
  brand?: Array<string | { value: string; label?: string }> | string;
  /** Which parts draw, in their fixed order: `line`, `thickness`, `opacity`, `brand`, `colors` (`"brand|colors"` for a sticky). Default all five. */
  parts?: Array<'line' | 'thickness' | 'opacity' | 'brand' | 'colors'> | string;
  /** The popover's accessible name (`role="dialog"`). Default `'Style'`. */
  label?: string;
  /** Any change, with the whole style: `{ line, thickness, opacity, color }`. */
  onChange?: (style: { line: 'solid' | 'dashed' | 'dotted'; thickness: number; opacity: number; color: string }) => void;
  /** Add colors (brand) was pressed, with the link. */
  onAddBrand?: (opener: HTMLElement | null) => void;
  /** The + under the swatches was pressed, with the button: the app opens its color picker. */
  onAddColor?: (opener: HTMLElement | null) => void;
  /** Extra content at the end. */
  children?: React.ReactNode;
}
/** The color and line popover (decision 4e, laid out as the reference whiteboard's in 4b-12): a card 196 wide with line style, Thickness and Opacity (stepped sliders, their names under the track on one line, the opacity's percent at its end), Brand colors (a heading over "+ Add colors"), and All colors: No color (the slashed swatch), then the palette in a grid of four `swatch-lg` (32) swatches that scrolls past six rows, the current with a check in black or white by its lightness, and a + under it for a custom color. Arrow keys move through the swatches. Holds no state. */
export declare function StylePopover(props: StylePopoverProps): React.ReactElement;
export declare namespace StylePopover {
  /** The default palette, as fresh records. */
  function palette(): Array<{ value: string; label: string }>;
  /** The color rule: what a value draws (`css`), its name, and whether it is No color; null when it is no color at all. */
  function color(value: unknown): { value: string; css: string; label: string; none: boolean } | null;
}

/** One quick-add button. A string is its label (and its value). */
export type NuiQuickAdd = string | { label?: string; value?: string; icon?: string; kbd?: string };

export interface PromptBoxProps extends NuiCommonProps {
  /** An agent is set up: the switch shows ("Ask agent") and `ask` is allowed. Default `false`, the one rule BoardActions and SidePanel follow. When absent or blank, the deprecated `ai` decides. */
  agents?: NuiBool;
  /** @deprecated Use `agents`, the reader-facing name of the same flag; read only when `agents` is absent or blank (spaces only count as blank), trimmed and in any case. */
  ai?: NuiBool;
  /** What Enter does: `note` adds a Note; `ask` starts a thread. Default `'ask'` with `agents`, else `'note'`; `ask` without `agents` reads as `note`. Controlled when `onModeChange` is given too. */
  mode?: 'note' | 'ask';
  /** Called with the new mode (the switch, or Tab in `ask` mode). */
  onModeChange?: (mode: 'note' | 'ask') => void;
  /** The `h2` that names the box and its field. Blank reads the default. Default "What are you working on?". */
  heading?: React.ReactNode;
  /** Default by mode: `note` "Type a note, a sum, or a plan. Enter adds it to the board."; `ask` "Describe what you want to plan". */
  placeholder?: string;
  /** The text typed so far. Controlled when `onChange` is given too. */
  value?: string;
  /** Initial text of an uncontrolled field. */
  defaultValue?: string;
  onChange?: React.ChangeEventHandler<HTMLTextAreaElement>;
  /** Enter, with the text and the mode. Shift Enter adds a line; Enter with nothing typed (only spaces, line breaks or invisible characters) calls nothing. */
  onSubmit?: (text: string, mode: 'note' | 'ask') => void;
  /** The quick-add buttons before More: a list, a JSON string, `"Note|Table"`, or `false` for none. At most 3; an entry with no label is skipped, one with no drawable icon draws `plus`. Default: Note (N), Table (T), Sticky (S). */
  quickAdd?: NuiQuickAdd[] | string | false;
  /** Called with a quick-add button's value. */
  onQuickAdd?: (value: string) => void;
  /** The More button, last in the row (the app's Menu: Image, Link, Mind map, Frame and the starting points). `false` hides it. */
  onMore?: (() => void) | false;
  /** The More menu is showing: More is `aria-expanded` and its tooltip steps aside. */
  moreOpen?: NuiBool;
  /** Default "Paste or drop anything onto the board · Double-click anywhere to add a note"; empty hides it. */
  hints?: React.ReactNode;
  /** Shown only without `agents`, as a link Button. Default "Set up an agent or your own model to build boards from a prompt". */
  setupText?: string;
  /** The setup line (the app opens Settings, Agents). */
  onSetup?: () => void;
  /** Escape anywhere in the box (except while the More menu is open, when Escape is the menu's): the host hides it for this visit and shows the Ask bar. */
  onClose?: () => void;
  /** Fading out over `duration-base` as the first block lands (at once under reduced motion). */
  leaving?: NuiBool;
  /** Default `true`. */
  autoFocus?: NuiBool;
  /** How the quick-add keys are written. Default `'windows'`. */
  platform?: Platform;
}
/** The empty board's prompt box: a heading, one large field that makes a note (or asks an agent once one is set up), up to three quick-add buttons and More, a line of hints and, without agents, a setup line. */
export declare function PromptBox(props: PromptBoxProps): React.ReactElement;

export interface FindBarProps extends NuiCommonProps {
  /** The text searched for. Uncontrolled unless `onQueryChange` is given. */
  query?: string;
  onQueryChange?: (query: string) => void;
  /** The match shown, 1-based; above `total` it reads `total`. */
  current?: NuiNumberish;
  /** How many matches. 0 with a query reads "No matches"; with neither, no count. A count above 99,999 reads "99,999+"; a negative or non-finite one shows no count. */
  total?: NuiNumberish;
  /** Shift Enter, Shift F3, or the Previous button. Never called with no matches. */
  onPrevious?: () => void;
  /** Enter, F3, or the Next button. Never called with no matches. */
  onNext?: () => void;
  /** Escape anywhere in the bar, or the Close button. */
  onClose?: () => void;
  /** Default `'Find on this board'`. */
  placeholder?: string;
  /** How the shortcuts are announced. Default `'windows'`. */
  platform?: Platform;
  /** Default `true`. */
  autoFocus?: NuiBool;
}
/** Ctrl F's small glass bar at the top of the canvas: the field, the count ("3 of 12"), previous, next and close. */
export declare function FindBar(props: FindBarProps): React.ReactElement;

/** A change along the replay's span: `{ at, tone }` or `"12 violet"`. */
export type NuiReplayTick = { at?: NuiNumberish; tone?: NuiTone } | string | number;
/** A thread that caused changes: `{ id, at, label }` or `"30 Lay out by week"` (its label is its id). */
export type NuiReplayMarker = { id?: string; at?: NuiNumberish; label?: string } | string;

export interface ReplayTimelineProps extends NuiCommonProps {
  /** Playing: the button shows Pause. Default `false`. */
  playing?: NuiBool;
  /** 1, 2, 4, 8 or 16 (or `"4x"`); others snap to the nearest doubling, and `NaN`, 0 or a negative reads 1. Default `1`. */
  speed?: NuiNumberish;
  /** The playhead, 0 to 100 percent of the span (clamped). Default `100` (now). */
  position?: NuiNumberish;
  /** The moment at the playhead ("4 Oct, 14:32"), at most 80 characters; the slider's `aria-valuetext`, which otherwise reads the percentage. */
  time?: string;
  /** Changes along the span, ticks in each tone's `-fg`: a list, a JSON string, or `"12 violet|30 signal"`. At most 500. */
  ticks?: NuiReplayTick[] | string;
  /** Threads that caused changes, as dots under the track: a list, a JSON string, or `"30 Lay out by week|…"`. At most 20; one with no label is skipped. Drawn and reached in track order. */
  markers?: NuiReplayMarker[] | string;
  /** The author filter's value; empty shows everyone. */
  author?: string;
  /** Play and Pause (Space while the timeline has focus). */
  onPlayToggle?: () => void;
  /** The speed button (the app opens the speed Menu). */
  onSpeedClick?: () => void;
  /** The speed Menu is showing. */
  speedMenuOpen?: NuiBool;
  /** A new playhead position, a whole number 0 to 100, from the keys or the pointer. */
  onSeek?: (position: number) => void;
  /** A marker pressed, with its id. */
  onMarker?: (id: string) => void;
  /** The author filter pressed (with its value), or `''` when it is cleared. */
  onAuthor?: (value: string) => void;
  /** The Close button. */
  onClose?: () => void;
}
/** Replay along the bottom of the canvas, like a video editor's timeline: Play or Pause, the speed, the moment at the playhead, the track with its changes and threads, the author filter and close. */
export declare function ReplayTimeline(props: ReplayTimelineProps): React.ReactElement;


declare global {
  interface Window {
    Nui: {
      Icon: typeof Icon;
      Highlight: typeof Highlight;
      Slot: typeof Slot;
      Button: typeof Button;
      Badge: typeof Badge;
      Kbd: typeof Kbd;
      Separator: typeof Separator;
      Avatar: typeof Avatar;
      Tooltip: typeof Tooltip;
      IconChip: typeof IconChip;
      MetaChip: typeof MetaChip;
      Figure: typeof Figure;
      EmptyState: typeof EmptyState;
      ProgressBar: typeof ProgressBar;
      PathText: typeof PathText;
      AvatarStack: typeof AvatarStack;
      StepDots: typeof StepDots;
      WorkingIcon: typeof WorkingIcon;
      Label: typeof Label;
      Input: typeof Input;
      Textarea: typeof Textarea;
      Field: typeof Field;
      Select: typeof Select;
      Switch: typeof Switch;
      Checkbox: typeof Checkbox;
      Slider: typeof Slider;
      SliderField: typeof SliderField;
      SegmentedControl: typeof SegmentedControl;
      Tabs: typeof Tabs;
      TonePicker: typeof TonePicker;
      CopyField: typeof CopyField;
      RadioGroup: typeof RadioGroup;
      IconPicker: typeof IconPicker;
      FilterChip: typeof FilterChip;
      InlineText: typeof InlineText;
      Surface: typeof Surface;
      Card: typeof Card;
      OptionCard: typeof OptionCard;
      Notice: typeof Notice;
      Menu: typeof Menu;
      CommandPalette: typeof CommandPalette;
      Toast: typeof Toast;
      BoardCard: typeof BoardCard;
      ListRow: typeof ListRow;
      List: typeof List;
      OptionCardGroup: typeof OptionCardGroup;
      CardGrid: typeof CardGrid;
      Overlay: typeof Overlay;
      Dialog: typeof Dialog;
      Sheet: typeof Sheet;
      Popover: typeof Popover;
      Banner: typeof Banner;
      Logo: typeof Logo;
      AppMark: typeof AppMark;
      TitleBar: typeof TitleBar;
      CaptionButtons: typeof CaptionButtons;
      WindowControls: typeof WindowControls;
      Breadcrumb: typeof Breadcrumb;
      SearchTrigger: typeof SearchTrigger;
      SidebarGroup: typeof SidebarGroup;
      SidebarItem: typeof SidebarItem;
      PanelHeader: typeof PanelHeader;
      EntityHeader: typeof EntityHeader;
      Section: typeof Section;
      PropertyRow: typeof PropertyRow;
      ChatMessage: typeof ChatMessage;
      ChangeCard: typeof ChangeCard;
      Sidebar: typeof Sidebar;
      Page: typeof Page;
      BoardSwitcherList: typeof BoardSwitcherList;
      BoardBar: typeof BoardBar;
      SidePanel: typeof SidePanel;
      ActivityEntry: typeof ActivityEntry;
      HistoryGraph: typeof HistoryGraph;
      LauncherWindow: typeof LauncherWindow;
      LaunchScreen: typeof LaunchScreen;
      OnboardingStep: typeof OnboardingStep;
      VaultRow: typeof VaultRow;
      ModelRow: typeof ModelRow;
      ModelForm: typeof ModelForm;
      AgentRow: typeof AgentRow;
      Note: typeof Note;
      NoteLine: typeof NoteLine;
      NoteText: typeof NoteText;
      NoteHeading: typeof NoteHeading;
      TableBlock: typeof TableBlock;
      Sticky: typeof Sticky;
      ImageCard: typeof ImageCard;
      LinkCard: typeof LinkCard;
      VideoCard: typeof VideoCard;
      Frame: typeof Frame;
      MindMap: typeof MindMap;
      Shape: typeof Shape;
      Ink: typeof Ink;
      TextBlock: typeof TextBlock;
      Toolbar: typeof Toolbar;
      ToolbarButton: typeof ToolbarButton;
      ToolbarSeparator: typeof ToolbarSeparator;
      ToolbarText: typeof ToolbarText;
      Connector: typeof Connector;
      Minimap: typeof Minimap;
      AskBar: typeof AskBar;
      AgentCursor: typeof AgentCursor;
      SelectionFrame: typeof SelectionFrame;
      ZoomControl: typeof ZoomControl;
      BoardActions: typeof BoardActions;
      BoardView: typeof BoardView;
      PromptBox: typeof PromptBox;
      FindBar: typeof FindBar;
      ReplayTimeline: typeof ReplayTimeline;
      ToolRail: typeof ToolRail;
      ToolFlyout: typeof ToolFlyout;
      ContextToolbar: typeof ContextToolbar;
      StylePopover: typeof StylePopover;
      utils: NuiUtils;
    };
  }
}
