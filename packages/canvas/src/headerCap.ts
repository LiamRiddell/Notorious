/**
 * @module
 * The most headers drawn at once (design specification 3.8, #2682): `MAXIMUM_HEADERS`, however
 * many blocks are selected. Everything selected on a board of 10,000 blocks once built a header,
 * eight elements each, for every selected note, 64,000 elements and a forced layout of three
 * seconds in one frame, because the headers of selected blocks were kept whatever their number.
 * Past the cap the hovered block's header is kept first, then the selected blocks', then the rest
 * in the order given; every band stays, since a band is a frame's name and costs one element.
 *
 * ```mermaid
 * flowchart LR
 *   LABELS["Every label of the blocks on screen"] --> OVER{"Headers over the cap?"}
 *   OVER -->|"no"| SAME["The same labels"]
 *   OVER -->|"yes"| PICK["Hovered, then selected, then the rest, up to the cap"]
 *   PICK --> KEPT["Bands and the chosen headers, in their order"]
 * ```
 */
import { MAXIMUM_HEADERS } from "./blockHeaders.ts";
import type { DrawnLabel } from "./drawnLabels.ts";

/**
 * `labels` with at most `most` headers among them: with no more than that, the same array; else
 * the headers of `hovered` blocks first, then those of `highlighted` blocks, then the others in
 * the order given, up to `most`, and every band. A cap that is no number above 0 keeps no header.
 */
export function capHeaders(
  labels: readonly DrawnLabel[],
  highlighted: ReadonlySet<string>,
  hovered: ReadonlySet<string>,
  most: number = MAXIMUM_HEADERS,
): readonly DrawnLabel[] {
  const room = Number.isFinite(most) && most > 0 ? Math.floor(most) : 0;
  let headers = 0;
  for (const label of labels) if (label.form !== "band") headers += 1;
  if (headers <= room) return labels;
  const chosen = new Set<string>();
  // Each pass takes the headers its test names, in the order given, while there is room.
  for (const wanted of [hovered, highlighted, null]) {
    for (const label of labels) {
      if (chosen.size >= room) break;
      if (label.form === "band" || chosen.has(label.id)) continue;
      if (wanted === null || wanted.has(label.id)) chosen.add(label.id);
    }
  }
  return labels.filter((label) => label.form === "band" || chosen.has(label.id));
}
