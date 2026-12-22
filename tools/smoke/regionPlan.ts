/**
 * @module
 * What the everyday run holds F6 to on the built app (#1731, design specification 4.19): from the
 * board, F6 goes from region to region until it is back on the board, and Shift+F6 goes the other
 * way. This is the pure check of the regions the keyboard visited, so the plan is tested apart from
 * the app. A window shows at least the title bar, the tool rail and the board, and every press
 * moves the keyboard to another region.
 */

/**
 * The most F6 presses a run makes before it says the ring never came back to the board.
 */
export const MAX_REGION_PRESSES = 12;

/**
 * The regions every window with a board open shows, which the ring must pass through.
 */
export const REQUIRED_REGIONS = Object.freeze(["title", "tools", "board"] as const);

/**
 * What is wrong with the regions the keyboard visited, or null. `forward` is the region the
 * keyboard was in after each F6 from the board, in order, ending on the board when the ring closed;
 * `back` is the region after one Shift+F6 from the board. An empty name is the keyboard outside
 * every region.
 */
export function ringProblem(forward: readonly string[], back: readonly string[]): string | null {
  if (forward.length === 0) return "F6 was never pressed";
  const stuck = forward.findIndex((name, at) => name === (forward[at - 1] ?? "board"));
  if (stuck >= 0) return `F6 press ${stuck + 1} stayed in the ${forward[stuck] || "no"} region`;
  if (forward.includes("")) return "F6 took the keyboard out of every region";
  if (forward.at(-1) !== "board") {
    return `F6 did not come back to the board in ${forward.length} presses: ${forward.join(", ")}`;
  }
  const missing = REQUIRED_REGIONS.filter((name) => !forward.includes(name));
  if (missing.length > 0) return `F6 never reached the ${missing.join(" or the ")} region`;
  const before = forward.at(-2);
  if (back[0] !== before) {
    return `Shift+F6 from the board went to ${back[0] ?? "nowhere"}, not the ${before} before it`;
  }
  return null;
}
