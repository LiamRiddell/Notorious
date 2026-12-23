/**
 * @module
 * The one table of block definitions, keyed by kind over the protocol's `BLOCK_KINDS`: the
 * shared kinds' here, and each kind a plugin package owns joined once its process is composed
 * (`joinBlockDefinition`, ADR-0368). Every lookup by a name that came from outside (a patch, an
 * agent, a stored board) goes through a `Map`, never a property read, so `__proto__`,
 * `constructor` or a `note` spelled with a look-alike letter finds nothing. A kind with no
 * definition in this process is one it does not know: the board keeps its stored blocks byte for
 * byte and reads leave them out.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { BLOCK_KINDS, type BlockKind, joinChoices } from "@notorious/protocol";
import type { BlockDefinition } from "./definition.ts";

import { BOARD_LINK } from "./boardLink.ts";
import { FRAME } from "./frame.ts";
import { GROUP } from "./group.ts";
import { LINK_CARD } from "./linkCard.ts";
import { NOTE } from "./note.ts";
import { TEXT } from "./text.ts";

/**
 * Every shared kind's definition, by kind. A kind a plugin package owns (the sticky, the stamp,
 * the table, the image, the drawing, the shape, the Mermaid diagram) is not here: it joins when
 * its process is composed.
 */
export const BLOCK_DEFINITIONS = Object.freeze({
  note: NOTE,
  frame: FRAME,
  boardLink: BOARD_LINK,
  textBlock: TEXT,
  group: GROUP,
  linkCard: LINK_CARD,
}) satisfies { readonly [K in BlockKind]?: BlockDefinition<K> };

/**
 * A table of one module per kind as a `Map` by kind name, for names from outside, checked when it
 * is built: an entry for every kind the protocol lists and for nothing else, each filed under its
 * own kind, so no kind is registered twice or as another. `what` names the modules in the error.
 * The canvas's drawings and the app's views are indexed by it too; theirs is `complete: false`,
 * since a kind a plugin package owns joins when the page is composed (ADR-0364 addendum), so a
 * kind with no entry is left out rather than refused.
 */
export function indexByKind<T>(
  table: Readonly<Record<string, T>>,
  kindOf: (entry: T) => unknown,
  what: string,
  complete = true,
): ReadonlyMap<string, T> {
  const listed = new Set<string>(BLOCK_KINDS);
  for (const key of Reflect.ownKeys(table)) {
    if (typeof key !== "string" || !listed.has(key)) {
      throw new ArgumentError({ message: `the ${what} list ${String(key)}, which is no kind` });
    }
  }
  const index = new Map<string, T>();
  for (const kind of BLOCK_KINDS) {
    const entry = Object.hasOwn(table, kind) ? table[kind] : undefined;
    if (entry === undefined && !complete) continue;
    // An entry filed under another kind's name would draw or export one kind as another.
    if (entry === undefined || kindOf(entry) !== kind) {
      const filed = entry === undefined ? "nothing" : String(kindOf(entry));
      throw new ArgumentError({ message: `the ${what} file ${filed} under ${kind}` });
    }
    index.set(kind, entry);
  }
  return index;
}

/**
 * The definitions by kind name, for names from outside: the shared kinds', then each joined one.
 */
const DEFINITIONS_BY_KIND = new Map<string, BlockDefinition>(
  indexByKind<BlockDefinition>(
    BLOCK_DEFINITIONS,
    (definition) => definition.kind,
    "block definitions",
    false,
  ),
);

/**
 * Every known kind's noun joined (`kindNouns`), made again on the first read after a kind joins.
 */
let nouns: string | null = null;

/**
 * No kinds left out of a list of nouns.
 */
const NO_KINDS: ReadonlySet<string> = new Set();

/**
 * The definition of a kind, or undefined for anything that is not a kind's name and for a kind
 * whose plugin package this process was not composed with.
 */
export function blockDefinition(kind: unknown): BlockDefinition | undefined {
  return typeof kind === "string" ? DEFINITIONS_BY_KIND.get(kind) : undefined;
}

/**
 * Joins the definition of a kind a plugin package owns (ADR-0368), checked by the caller
 * (`kindJoin.ts`). Answers false, joining nothing, for a kind that already has one, so a shared
 * kind is never replaced and a kind is never defined twice.
 */
export function joinBlockDefinition(definition: BlockDefinition): boolean {
  if (DEFINITIONS_BY_KIND.has(definition.kind)) return false;
  DEFINITIONS_BY_KIND.set(definition.kind, definition);
  nouns = null;
  return true;
}

/**
 * Whether the eraser removes a block of this definition (#559, ADR-0215): a drawing, a kind drawn
 * from points, and nothing else, never a note, a sticky, a shape, a frame or a line. This is the
 * one place the answer lives; the scene's swipe and the page's erase both ask it.
 */
export function erasable(definition: BlockDefinition | undefined): boolean {
  return definition?.fields.points === true;
}

/**
 * Whether a block of `kind` may be another block's `parent`: a frame, which contains blocks inside
 * its box, or a group, which gathers its members wherever they are (ADR-0126). Anything that is no
 * kind's name holds nothing.
 */
export function holdsBlocks(kind: unknown): boolean {
  const definition = blockDefinition(kind);
  return definition !== undefined &&
    (definition.canContain || definition.fields.members === true);
}

/**
 * Whether `kind` names the group kind, whose members name it as their parent (ADR-0126).
 */
export function isGroupKind(kind: unknown): boolean {
  return blockDefinition(kind)?.fields.members === true;
}

/**
 * Whether a value names a kind of block this build knows.
 */

export function isBlockKind(kind: unknown): kind is BlockKind {
  return typeof kind === "string" && DEFINITIONS_BY_KIND.has(kind);
}

/**
 * Every kind this process knows with its article as one choice, for messages and descriptions:
 * "a note, a sticky or a frame", in the protocol's order, a joined kind's included. Kinds named in
 * `without` are left out (the kinds a build has off, #3980).
 */
export function kindNouns(without: ReadonlySet<string> = NO_KINDS): string {
  // A list that leaves kinds out (those a build has off) is made each time, since it is rare.
  if (without.size > 0) {
    return joinChoices(
      BLOCK_KINDS.filter((kind) => !without.has(kind)).flatMap((kind) =>
        DEFINITIONS_BY_KIND.get(kind)?.noun.indefinite ?? []
      ),
    );
  }
  nouns ??= joinChoices(
    BLOCK_KINDS.flatMap((kind) => DEFINITIONS_BY_KIND.get(kind)?.noun.indefinite ?? []),
  );
  return nouns;
}
