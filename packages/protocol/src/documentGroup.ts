/**
 * @module
 * The link between the halves of one command that writes several documents (ADR-0404 §5, #1673,
 * protocol 60): a `group` id every half's commit names, and the versions of the other documents
 * each half was made against (`deps`). History groups by the group, and a restore follows the
 * deps, never the commits' times, so two halves stamped years apart still restore together.
 *
 * A version is given as its frontiers: the last change of each writer it holds that no other
 * change it holds builds on, each written `counter@peer`, almost always one. Everything here is
 * read from a message or a commit another device wrote, so the group is 32 lower-case hex digits,
 * a document a 26-character vault id, and a change id decimal digits only; a prototype name, a
 * path or a look-alike character reads as no link at all. A link fits in a commit message, which
 * keeps 1,000 characters: at most 4 documents of at most 4 frontiers each.
 */
import {
  check,
  checkJson,
  type Infer,
  list,
  object,
  ownField,
  text,
  unknownValue,
} from "@notorious/validation";

/**
 * The form of a group id: 128 random bits as 32 lower-case hex digits, never guessed.
 */
export const DOCUMENT_GROUP_PATTERN = /^[0-9a-f]{32}$/;

/**
 * The form of a document a group names: a board's or a content document's 26-character vault id.
 */
export const GROUP_DOCUMENT_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The most other documents one half of a group names.
 */
export const MAX_GROUP_DEPS = 4;

/**
 * The most frontiers one version names: concurrent writers' last changes, almost always one.
 */
export const MAX_GROUP_FRONTIERS = 4;

/**
 * The form of one frontier: a change's counter and its writer's peer id, `counter@peer`.
 */
export const GROUP_FRONTIER_PATTERN = /^[0-9]{1,10}@[0-9]{1,20}$/;

/**
 * A group id.
 */
export const DOCUMENT_GROUP = text({
  min: 32,
  max: 32,
  pattern: DOCUMENT_GROUP_PATTERN,
  description: "The group every half of one command names",
});

/**
 * A version as its frontiers; none for a document with no change yet.
 */
export const GROUP_VERSION = list(text({ min: 3, max: 32, pattern: GROUP_FRONTIER_PATTERN }), {
  max: MAX_GROUP_FRONTIERS,
});

/**
 * One other document a half was made against, and its version then.
 */
export const GROUP_DEP = object({
  document: text({ min: 26, max: 26, pattern: GROUP_DOCUMENT_PATTERN }),
  version: GROUP_VERSION,
});

/**
 * One other document a half was made against.
 */
export type GroupDep = Infer<typeof GROUP_DEP>;

/**
 * What a half of a group carries: the group, and the other documents it was made against.
 */
export const GROUP_LINK = object({
  group: DOCUMENT_GROUP,
  deps: list(GROUP_DEP, { max: MAX_GROUP_DEPS }),
});

/**
 * What a half of a group carries.
 */
export type GroupLink = Infer<typeof GROUP_LINK>;

/**
 * The longest commit message read for a group link. A board actor's messages are far shorter and
 * Loro keeps up to 1,000 characters of one.
 */
export const MAX_GROUP_MESSAGE = 4_000;

/**
 * The group a commit message names and the versions it was made against, or null for a change in
 * no group, a message no actor wrote, and a link that does not read (a hostile file). The vault
 * worker reads it to hold a change until the documents it names are here (ADR-0444).
 */
export function readGroupLink(message: string | null): GroupLink | null {
  if (message === null || message.length > MAX_GROUP_MESSAGE || !message.startsWith("{")) {
    return null;
  }
  const read = checkJson(unknownValue(), message);
  if (!read.ok || Array.isArray(read.value)) return null;
  const link = check(GROUP_LINK, {
    group: ownField(read.value, "group"),
    deps: ownField(read.value, "deps"),
  });
  return link.ok ? link.value : null;
}
