/**
 * @module
 * The kinds the public alpha ships (docs/releases.md, the owner's choice), in one list that the
 * tests of "every alpha kind" share. Adding a kind here fails each of those tests until the kind
 * has its row there.
 */

/**
 * The kinds the public alpha ships.
 */
export const ALPHA_KINDS: readonly string[] = [
  "sticky",
  "note",
  "textBlock",
  "shape",
  "frame",
  "linkCard",
  "boardLink",
  "mermaid",
  "stroke",
  "image",
  "group",
];
