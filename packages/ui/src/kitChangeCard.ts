/**
 * @module
 * How a ChangeCard draws plain words (#4329), which the kit's build does not carry yet: the text of
 * a block before and after a change, each under its name. The names carry the difference, so nothing
 * is tinted or struck, which is hard to read over many lines. The card's markup for it comes from
 * the recorded patches in `tools/kitChangeCardPatches.ts`.
 *
 * ```mermaid
 * flowchart LR
 *   HERE["Starts with its text"] --> GROWS["As high as the text, six lines at most"]
 *   LATE["Starts waiting"] --> HELD["Three lines high, whatever arrives"]
 *   GROWS --> SCROLL["Longer text scrolls inside"]
 *   HELD --> SCROLL
 * ```
 */

/**
 * The two sides, their names, and the text of each: every space and line break kept, a long word
 * broken, the text open to selection, and its height limited. The space above a text is the room its
 * focus ring takes, so the ring stands clear of the name. Every text has it, also one too short to
 * scroll, so a card is the same size either way (#4440). Written one step more specific than the
 * kit's rules (ADR-0410).
 */
export const CHANGE_CARD_WORDS_CSS: string = [
  ":root .nui-change-card__sides { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }",
  ":root .nui-change-card__side-name { color: var(--muted-foreground); }",
  ":root .nui-change-card__words { margin-top: calc(var(--focus-ring-gap) + var(--focus-ring-width)); max-height: calc(6 * var(--text-small-line)); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--foreground); -webkit-user-select: text; user-select: text; }",
  ":root .nui-change-card__words[data-held] { height: calc(3 * var(--text-small-line)); }",
  ':root .nui-change-card__side[data-kind="before"] .nui-change-card__words { color: var(--muted-foreground); }',
].join("\n");
