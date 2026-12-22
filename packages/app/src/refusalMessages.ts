/**
 * @module
 * What the page says when the board refuses a change (ADR-0312, #1057). The core answers every
 * refusal with a stable code and an English sentence written for agents and logs; agents keep
 * both exactly as they are. The page reads the code and says the catalog's sentence in the
 * language shown, so a person is never handed the core's English in another language. A code the
 * page does not know (a newer core) is shown with the core's own sentence, which is honest: it is
 * the only words there are.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["core: code + English sentence"] --> PAGE{"code has a sentence?"}
 *   PAGE -->|"yes"| CATALOG["catalog sentence in the language shown"]
 *   PAGE -->|"no"| ENGLISH["the core's sentence as it came"]
 * ```
 */
import { MAX_RUN_OPERATIONS } from "@notorious/protocol";
import { translate } from "./language.ts";
import { kindNoun } from "./blocks/shared/kindNoun.ts";

/**
 * What the board names when a change needs something gone: "no block g1", "groups: no block g1",
 * "no connector l1". Ids are short runs of letters, digits, dashes and underscores.
 */
const GONE = /(?:^|[^A-Za-z])no (block|connector) ([A-Za-z0-9_-]{1,64})(?![A-Za-z0-9_-])/;

/**
 * What the page says when the board refused a change with `missing` (parity_08): which thing is
 * gone, by its kind, from the catalog ("This group is no longer on the board"), when the refusal
 * names a block or line the page still draws; else null, and the generic sentence is said.
 * `kindOf` answers the kind of a block the page draws, `drawsLine` whether it draws a line.
 */
export function goneRefusal(
  english: string,
  kindOf: (id: string) => string | undefined,
  drawsLine: (id: string) => boolean,
): string | null {
  const named = GONE.exec(english.slice(0, 2_000));
  if (named === null) return null;
  const [, what, id] = named;
  if (id === undefined) return null;
  if (what === "connector") return drawsLine(id) ? translate("refusal.goneLine") : null;
  const kind = kindOf(id);
  return kind === undefined ? null : translate("refusal.gone", { noun: kindNoun(kind, "bare") });
}

/**
 * The words for a refusal in the language shown: the catalog's sentence for its code or the core's sentence as it came for a code the
 * page does not know. `not_allowed` carries the specific reason (a board a newer Notorious made,
 * a vault that cannot be written), which the read-only banner already words in the catalog; a
 * generic sentence would lose it.
 */
export function refusalMessage(code: string, english: string): string {
  if (code === "not_allowed") return english;
  // Two messages with a branch for each code (a choice holds at most 16 options), so the page
  // carries two ids; a code with no branch answers nothing, and the core's sentence is then all
  // there is.
  return translate("refusal.change", { code }) || translate("refusal.board", { code }) || english;
}

/**
 * What the page says when a gesture or an edit would send more calls than one change holds
 * (MAX_RUN_OPERATIONS, #1324), before it sends any: how many it makes and how many fit, so the
 * person can select fewer. `count` is the number of calls.
 */
export function tooLargeRefusal(count: number): string {
  return translate("refusal.tooLarge", { count, max: MAX_RUN_OPERATIONS });
}

/**
 * What the page says when the eraser left `left` drawings whole because cutting them too would
 * pass what one change holds (#1324): the rest are erased, and erasing again finishes them.
 */
export function erasedInPart(left: number): string {
  return translate("refusal.erasedInPart", { left, max: MAX_RUN_OPERATIONS });
}
