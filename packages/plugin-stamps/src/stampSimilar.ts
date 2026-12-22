/**
 * @module
 * Select similar's row for stamps (#61, #1310, ADR-0330): a stamp's kind is its stamp, so the row
 * that matches by kind says which: "All thumbs up stamps" for stamps of one, "All stamps like
 * these" for several, each finding those stamps only (`board.selection.similar` matches a stamp
 * by its stamp). The app's menu reads it from the stamp's view (`similarWords`).
 */
import { stampOf } from "./stampDefinition.ts";
import { translate } from "./stampsWords.ts";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { STAMP_LOOKS, stampValues } from "./stampLooks.ts";

/**
 * The words of the row matching stamps: the one stamp they all are, or that there are several.
 */
export function stampSimilarWords(blocks: readonly Pick<SceneBlock, "style">[]): string {
  const stamps = new Set(blocks.map((block) => stampOf(block)));
  const [only] = stamps;
  if (stamps.size !== 1 || only === undefined) return translate("similar.stamps");
  const words = translate(STAMP_LOOKS[only].words, stampValues(only)).toLowerCase();
  return translate("similar.stamp", { stamp: words });
}
