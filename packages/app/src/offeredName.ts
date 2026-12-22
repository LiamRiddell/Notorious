/**
 * @module
 * The name a new board opens with in the title bar, ready to type over (#2053), is the app's offer
 * and not yet the person's choice (#3922): the first Ctrl+V after a new board opens belongs to
 * the board, as a paste anywhere on it does, and must not rename it. The offer holds until the
 * person chooses the name: a key other than a paste chord or a lone modifier, or a press in the
 * field. A person can still type a name straight away, since the first key chooses it and goes
 * into the field as it always did; once chosen, every paste goes into the field.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["New board opens, name offered"] --> PASTE["Ctrl+V"] -->|"still offered"| BOARD["The board takes the paste"]
 *   OPEN --> KEY["A key or a press in the name"] --> CHOSEN["Chosen: the field takes pastes"]
 * ```
 */

/**
 * The attribute that marks the name field while its name is only offered.
 */
export const NAME_OFFERED = "data-name-offered";

/**
 * Whether a clipboard event aimed at `target` is aimed at a name that is only offered.
 */
export function nameOffered(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return target.closest(`[${NAME_OFFERED}="true"]`) !== null;
}

/**
 * The part of a key press that says whether it chooses the name.
 */
export interface NameKey {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * The keys that are held down for a chord and make no choice alone.
 */
const MODIFIERS: ReadonlySet<string> = new Set(["Control", "Meta", "Shift", "Alt", "AltGraph"]);

/**
 * Whether a key pressed in the offered name chooses it: any key but a lone modifier (the Ctrl of
 * Ctrl+V) and the paste chords themselves (Ctrl+V, Cmd+V, Shift+Insert), which are the paste the
 * board is to take.
 */
export function choosesName(press: NameKey): boolean {
  if (typeof press.key !== "string" || press.key === "" || MODIFIERS.has(press.key)) return false;
  const chord = press.ctrlKey || press.metaKey;
  if (chord && press.key.toLowerCase() === "v") return false;
  return !(press.shiftKey && press.key === "Insert");
}
