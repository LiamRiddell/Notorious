/**
 * @module
 * The kinds' stories: one block of each kind on the real board, drawn and edited through its
 * kind's module (packages/app/src/blocks/). Each kind has three stories, run in both themes:
 * its card, drawn by its view; selected, which mounts its kind's instance and puts its rows at
 * the head of the right-click menu; and edited, where a double click opens its editor and
 * leaving with Escape sends the commands the app sends. Every kind is edited where it sits, at
 * every zoom; inlineEditing.stories.tsx holds every way into and out of an edit. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  cardDrawnByItsView,
  selectingMountsItsKind,
} from "../../../storybook/harness/blockPlays.ts";
import { doubleClickTypeEscape } from "../../../storybook/harness/editingPlays.ts";
import {
  blockHeaderIsScreenSized,
  headerActionsWork,
  renameByKey,
  renameFromHeader,
} from "../../../storybook/harness/blockHeaderPlays.ts";
import { headerButtonsTakeFocus } from "../../../storybook/harness/linkHeaderPlays.ts";
import { collidingHeadersResolve } from "../../../storybook/harness/restingHeaderPlays.ts";
import { tabReachesHeaderButtons } from "../../../storybook/harness/headerKeyPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  drawnWithoutKitCards,
  foldedNoteIsItsStrip,
  heldByAnAgent,
  hoverShowsTheActions,
  lockedNoteHasNoHandles,
  markdownRendersAtRest,
  multiSelectionShowsTheSharedBar,
  proseWithNumbersIsText,
} from "../../../storybook/harness/noteBlockStates.ts";
import { failingLineKeepsTheEditorInsideItsNote } from "../../../storybook/harness/noteEditFitPlays.ts";
import {
  changedLineIsAtOnceWhenReduced,
  changedResultCrossFades,
  changedResultIsAtOnceWhenReduced,
  noteBodyStartsWhereTheCanvasDraws,
  peekFadesWhenReduced,
  peekGrowsFromItsHeader,
  remoteChangeMarksTheLine,
} from "../../../storybook/harness/noteStatePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The note's stories: its one block, at 100%, so its kit card is drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Note",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The note's card: the kit's Note with its title, its lines and their results.
 */
export const Card: Story<BoardStoryArgs> = {
  name: "Card",
  play: () => cardDrawnByItsView("kind-note", ["Budget", "Flights: 2 * 420", "840"]),
};

/**
 * The note selected: its instance mounts and its Copy as Markdown, Fit height to content and
 * Collapse rows head the menu.
 */
export const Selected: Story<BoardStoryArgs> = {
  name: "Selected",
  play: () =>
    selectingMountsItsKind("kind-note", [
      "Copy as Markdown",
      "Fit height to content",
      "Collapse or expand",
    ]),
};

/**
 * The note edited where it sits: a double click, typing and Escape send a text insert.
 */
export const Editing: Story<BoardStoryArgs> = {
  name: "Editing",
  play: () => doubleClickTypeEscape("kind-note"),
};

/**
 * The note edited with a line that cannot be answered: its message sits on its own row, the
 * answers stay inside the note and no scrollbar runs under the last line (#3975).
 */
export const EditingAFailingLine: Story<BoardStoryArgs> = {
  name: "Editing a failing line",
  args: { solve: true },
  play: () => failingLineKeepsTheEditorInsideItsNote("kind-note"),
};

/**
 * The note's header above its card at 100%: the pill with its icon and title, 32 pixels high and
 * 8 above the card, and the card a clean body with no header row of its own.
 */
export const HeaderAtHundredPercent: Story<BoardStoryArgs> = {
  name: "Header at 100%",
  args: { zoom: 1 },
  play: () => blockHeaderIsScreenSized("kind-note", "Budget"),
};

/**
 * At 25% the header is the same 32 pixels on screen, not a quarter of it.
 */
export const HeaderAtTwentyFivePercent: Story<BoardStoryArgs> = {
  name: "Header at 25%",
  args: { zoom: 0.25 },
  play: () => blockHeaderIsScreenSized("kind-note", "Budget"),
};

/**
 * Just under the 35% level of detail swap, where the GPU draws the card.
 */
export const HeaderAtThirtyFourPercent: Story<BoardStoryArgs> = {
  name: "Header at 34%",
  args: { zoom: 0.34 },
  play: () => blockHeaderIsScreenSized("kind-note", "Budget"),
};

/**
 * Just over the swap, where the kit draws the card: the header has not moved or changed.
 */
export const HeaderAtThirtySixPercent: Story<BoardStoryArgs> = {
  name: "Header at 36%",
  args: { zoom: 0.36 },
  play: () => blockHeaderIsScreenSized("kind-note", "Budget"),
};

/**
 * At 400% the header is still 32 pixels high, pinned to the visible board when the corner is off.
 */
export const HeaderAtFourHundredPercent: Story<BoardStoryArgs> = {
  name: "Header at 400%",
  args: { zoom: 4 },
  play: () => blockHeaderIsScreenSized("kind-note", "Budget"),
};

/**
 * A double click on the header's title renames the note where it is, the caret at the click.
 */
export const RenameFromHeader: Story<BoardStoryArgs> = {
  name: "Rename from the header",
  args: { zoom: 1 },
  play: () => renameFromHeader("kind-note", "Budget"),
};

/**
 * F2 on the selected note opens its name in the header with the whole name selected.
 */
export const RenameByKey: Story<BoardStoryArgs> = {
  name: "Rename by F2",
  args: { zoom: 1 },
  play: () => renameByKey("kind-note", "Budget"),
};

/**
 * Tab on the board's stop reaches the selected note's header buttons, the focus ring is drawn on
 * the one the keyboard is on, and Escape returns to the board.
 */
export const TabIntoHeader: Story<BoardStoryArgs> = {
  name: "Tab into the header",
  args: { zoom: 1, chrome: true, contextUi: true },
  play: () => tabReachesHeaderButtons("kind-note"),
};

/**
 * The selected note's header shows its action pill: the chevron folds and unfolds it, and More
 * opens its menu.
 */
export const HeaderActions: Story<BoardStoryArgs> = {
  name: "Header actions",
  args: { zoom: 1, contextUi: true },
  play: () => headerActionsWork("kind-note"),
};

/**
 * Someone else adds a line to the note at rest: the line takes `assistant-soft` for 4 seconds,
 * then fades back over `duration-slow` (#1875).
 */
export const ChangedLine: Story<BoardStoryArgs> = {
  name: "Changed line",
  args: { zoom: 1 },
  play: remoteChangeMarksTheLine,
};

/**
 * Reduced motion: a line someone else changed takes its fill at once and gives it up with no fade.
 */
export const ChangedLineReducedMotion: Story<BoardStoryArgs> = {
  name: "Changed line, reduced motion",
  args: { zoom: 1 },
  play: changedLineIsAtOnceWhenReduced,
};

/**
 * A result that changes cross fades with a blur over `duration-swap` (#1875).
 */
export const ResultCrossFade: Story<BoardStoryArgs> = {
  name: "Result cross fades",
  args: { zoom: 1 },
  play: changedResultCrossFades,
};

/**
 * Reduced motion: a changed result is replaced at once.
 */
export const ResultCrossFadeReducedMotion: Story<BoardStoryArgs> = {
  name: "Result cross fade, reduced motion",
  args: { zoom: 1 },
  play: changedResultIsAtOnceWhenReduced,
};

/**
 * Focus: Tab from the board's stop reaches the note header's fold chevron and More in turn, the
 * ring on the one the keyboard is on. The header's Pressed look is held by the shared header
 * stories (`Blocks/Header states/A header button follows the pointer`) on this same note.
 */
export const HeaderButtonsFocus: Story<BoardStoryArgs> = {
  name: "Focus on the header's buttons",
  args: { zoom: 1, chrome: true },
  play: () => headerButtonsTakeFocus("kind-note", ["fold", "more"]),
};

/**
 * The peek of the collapsed note grows from its header over `duration-base` (#1875).
 */
export const PeekGrows: Story<BoardStoryArgs> = {
  name: "Peek grows from the header",
  args: { zoom: 1 },
  play: peekGrowsFromItsHeader,
};

/**
 * Reduced motion: the peek only fades in.
 */
export const PeekReducedMotion: Story<BoardStoryArgs> = {
  name: "Peek, reduced motion",
  args: { zoom: 1 },
  play: peekFadesWhenReduced,
};

/**
 * Just under the swap, the board draws the note's lines itself, from the place the kit's card
 * starts them (#1838).
 */
export const BodyAtThirtyFourPercent: Story<BoardStoryArgs> = {
  name: "Body at 34%",
  tags: ["pixel-ratios"],
  args: { zoom: 0.34 },
  play: () => noteBodyStartsWhereTheCanvasDraws("kind-note"),
};

/**
 * Just over the swap, the kit's card starts its first row where the middle drawing did: the same
 * padding at 36% as at 34%.
 */
export const BodyAtThirtySixPercent: Story<BoardStoryArgs> = {
  name: "Body at 36%",
  tags: ["pixel-ratios"],
  args: { zoom: 0.36 },
  play: () => noteBodyStartsWhereTheCanvasDraws("kind-note"),
};

/**
 * At 100% the same first row, the same place.
 */
export const BodyAtHundredPercent: Story<BoardStoryArgs> = {
  name: "Body at 100%",
  tags: ["pixel-ratios"],
  args: { zoom: 1 },
  play: () => noteBodyStartsWhereTheCanvasDraws("kind-note"),
};

/**
 * The pointer over the note shows its header's actions; over empty board it takes them away.
 */
export const Hover: Story<BoardStoryArgs> = {
  name: "Hover",
  play: hoverShowsTheActions,
};

/**
 * Two blocks selected show the one shared bar.
 */
export const Multi: Story<BoardStoryArgs> = {
  name: "Multi selection",
  args: { fixture: "per-kind", kind: undefined, contextUi: true, zoom: 0.6 },
  play: multiSelectionShowsTheSharedBar,
};

/**
 * A locked note has no handles and opens no editor, and unlocks by the same command.
 */
export const Locked: Story<BoardStoryArgs> = {
  name: "Locked",
  play: lockedNoteHasNoHandles,
};

/**
 * A folded note is its strip alone: shorter than the card, with no body rows.
 */
export const Folded: Story<BoardStoryArgs> = {
  name: "Folded",
  play: foldedNoteIsItsStrip,
};

/**
 * An agent holds the note: the overlay draws the holder's outline and the card draws no second
 * edge of its own.
 */
export const HeldByAgent: Story<BoardStoryArgs> = {
  name: "Held by an agent",
  // The agent's outline breathes while it works, so the picture depends on the frame it shows.
  tags: ["unsteady-picture"],
  play: heldByAnAgent,
};

/**
 * Far out, the board draws a plain tile in the note's fill and no kit card.
 */
export const FarOut: Story<BoardStoryArgs> = {
  name: "Far out",
  args: { zoom: 0.1 },
  play: () => drawnWithoutKitCards(null),
};

/**
 * At 25% the board draws the note's lines and its header chip, and no kit card.
 */
export const Middle: Story<BoardStoryArgs> = {
  name: "Middle zoom",
  args: { zoom: 0.25 },
  play: () => drawnWithoutKitCards(true),
};

/**
 * Markdown written into the note is drawn rendered at rest: a heading with no `#`, marks as
 * elements, a divider, a quote and checklist boxes (#1742).
 */
export const MarkdownAtRest: Story<BoardStoryArgs> = {
  name: "Markdown at rest",
  tags: ["pixel-ratios"],
  play: markdownRendersAtRest,
};

/**
 * Prose with a version, a license, quoted words and a web address is drawn as plain text: no
 * mono face, no code colors and no results column, as it was on the launch board (#3938).
 */
export const ProseWithNumbers: Story<BoardStoryArgs> = {
  name: "Prose with numbers and quotes",
  tags: ["pixel-ratios"],
  play: proseWithNumbersIsText,
};

/**
 * Two notes whose headers would collide: one keeps its title, the other is a chip, and selecting
 * the chip's note gives it its title back.
 */
export const CollidingHeaders: Story<BoardStoryArgs> = {
  name: "Headers that collide",
  args: { fixture: "two-notes", zoom: 1 },
  play: collidingHeadersResolve,
};
