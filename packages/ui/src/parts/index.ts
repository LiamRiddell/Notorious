/**
 * @module
 * The parts the design system's kit does not carry yet, made here and reached under the kit's one
 * name, `Nui` (ADR-0686). Each part is one file in this folder with its style beside it
 * (`<part>Css.ts`, in the kit amendments sheet), and is listed in `MADE_PARTS`. When a synced kit
 * ships a part of the same name the kit's wins, and `tests/madeParts.test.ts` fails until the made
 * one is taken out. `deno task kit:sync` writes `src/kit/` only, so a sync never touches these.
 */
import { ChangeRow } from "./changeRow.tsx";
import { DockedPanel } from "./dockedPanel.tsx";
import { PlaceMark } from "./placeMark.tsx";
import { ReturnPill } from "./returnPill.tsx";
import { WriterLine } from "./writerLine.tsx";

/**
 * The made parts, by the name each is reached under on `Nui`.
 */
export const MADE_PARTS = Object.freeze({
  ChangeRow,
  DockedPanel,
  PlaceMark,
  ReturnPill,
  WriterLine,
});

/**
 * The made parts' types.
 */
export type MadeParts = typeof MADE_PARTS;

/**
 * The kit with the made parts added. A name the kit carries is the kit's: the made part of that
 * name is left out.
 */
export function withMadeParts<Kit extends object, Made extends object>(
  kit: Kit,
  made: Made,
): Made & Kit {
  return { ...made, ...kit };
}
