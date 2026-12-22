/**
 * @module
 * A color for each thread (ADR-0640). When several threads work at once, the owner has to tell
 * them apart at a glance, so each thread's number maps to one of six slots, and everything that
 * belongs to the thread (its pin, its number badge, its change card and the visual lane's morph
 * ring) reads the same custom properties from the nearest element that carries `data-thread-color`:
 *
 * - `--thread-color`: the thread's ring or line color (3 to 1 or more against the card);
 * - `--thread-fill`: the fill of the thread's number badge;
 * - `--thread-on-color`: the text on that fill (4.5 to 1 or more), in both themes.
 *
 * The exports of this module are a contract other lanes read: `THREAD_COLORS`, `threadColorSlot`,
 * `threadColorAttribute` and `threadColorRules` keep their names and meaning.
 *
 * The color is a pure function of the thread's number, so it is the same in every tab and after a
 * reload, and it never depends on which threads are running. No value here is a color: each is the
 * name of a kit token (`--thread-N-fill`, `--thread-N-ink`, `--thread-N-ring` in
 * `packages/ui/tokens/tokens.css`), which carries a value for each theme, chosen so the contrast
 * holds. A test reads the kit's values and checks the ratios.
 *
 * ```mermaid
 * flowchart LR
 *   Number[Thread number] --> Slot[Slot 1 to 6]
 *   Slot --> Attribute[data-thread-color on pin, badge and card]
 *   Attribute --> Rules[Style rules set the three properties]
 *   Rules --> Ring[Morph ring: var --thread-color, else var --ring]
 * ```
 */

/**
 * One slot of the palette: the kit tokens for the badge fill, the text on it and the ring.
 */
export interface ThreadColorSlot {
  readonly slot: number;
  readonly fill: string;
  readonly ink: string;
  readonly ring: string;
}

/**
 * The six slots, in order. Adjacent numbers differ in hue: blue, orange, green, violet, teal, pink.
 */
export const THREAD_COLORS: readonly ThreadColorSlot[] = [1, 2, 3, 4, 5, 6].map((slot) => ({
  slot,
  fill: `--thread-${slot}-fill`,
  ink: `--thread-${slot}-ink`,
  ring: `--thread-${slot}-ring`,
}));

/**
 * The slot (1 to 6) of a thread's number. Numbers count from 1 and wrap around the palette; a
 * number that is not a positive whole number (zero, negative, fractional, NaN, infinite) takes
 * the first slot, never an error.
 */
export function threadColorSlot(number: number): number {
  if (!Number.isSafeInteger(number) || number < 1) return 1;
  return ((number - 1) % THREAD_COLORS.length) + 1;
}

/**
 * The value for the `data-thread-color` attribute of everything that belongs to a thread.
 */
export function threadColorAttribute(number: number): string {
  return String(threadColorSlot(number));
}

/**
 * The style rules that give each slot its two custom properties. They go in the overlay's style
 * sheet once; any element with the attribute, and everything inside it, reads them.
 */
export function threadColorRules(): string {
  return THREAD_COLORS.map((entry) =>
    `[data-thread-color="${entry.slot}"] { --thread-color: var(${entry.ring}); --thread-fill: var(${entry.fill}); --thread-on-color: var(${entry.ink}); }`
  ).join("\n");
}
