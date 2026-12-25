/**
 * @module
 *
 * The `control-states` rule of docs/style-guide.md (#4181, ADR-0692): every kit class a person can
 * act on draws itself hovered and held, or says why not in `kitStatesOwed.ts`. The sheet read is
 * the one the app ships: the kit's own, then the amendments to it.
 */
import { join } from "@std/path";
import { IOError } from "@notorious/validation/errors";
// Named by path: `@notorious/ui` itself loads the kit's parts, which this check never draws.
import { KIT_AMENDMENTS_CSS } from "../../packages/ui/src/kitAmendments.ts";
import { type MissingState, missingStates } from "../../packages/ui/src/kitStateWalk.ts";
import { OWED_STATES, type OwedStates } from "../../packages/ui/src/kitStatesOwed.ts";
import type { Violation } from "./rules.ts";

/**
 * The kit's own sheet, from the repository's root.
 */
export const KIT_SHEET = "packages/ui/src/kit/bundle.css";

/**
 * Where a held fill is added, which is where a missing state is mended.
 */
const PRESSED_TABLE = "packages/ui/src/kitPressed.ts";

/**
 * Where the reasons are written.
 */
const OWED_LIST = "packages/ui/src/kitStatesOwed.ts";

/**
 * What to do about one gap.
 */
function describe({ className, state }: MissingState): string {
  if (state === "stale") {
    return `.${className} has a press reason it no longer needs; take it off the list`;
  }
  const missing = state === "hover" ? "hover" : "pressed";
  return `.${className} has no ${missing} rule; add one here, or its reason to ${OWED_LIST}`;
}

/**
 * The `control-states` findings for a sheet, given the reasons.
 */
export function checkControlStates(css: string, owed: OwedStates = OWED_STATES): Violation[] {
  return missingStates(css, owed).map((gap) => ({
    path: gap.state === "stale" ? OWED_LIST : PRESSED_TABLE,
    line: 0,
    rule: "control-states",
    message: describe(gap),
  }));
}

/**
 * The sheet the app ships, from the repository at `root`. A kit sheet that cannot be read is an
 * `IOError`: a check that passed without it would prove nothing.
 */
export async function readShippedSheet(root: string): Promise<string> {
  const kit = await Deno.readTextFile(join(root, KIT_SHEET)).catch((cause) => {
    throw new IOError({ message: `The kit's sheet could not be read: ${KIT_SHEET}`, cause });
  });
  return `${kit}\n${KIT_AMENDMENTS_CSS}`;
}
