/**
 * @module
 * Every way into and out of an edit, on the real board, run in both themes
 * (docs/architecture/block-modules.md, The editing lifecycle): each kind edited where it sits,
 * a frame renamed in its band, an edit opened by a double click, a click on the selected block,
 * Enter and typing over a sticky, undo inside the edit and then on the board, the edit at 20%
 * and at 300%, entering at 5%, 34%, 35%, 100% and 400%, the wheel and a zoom out mid-edit,
 * middle and right drags mid-edit, a press on the edit outside its text, and what goes wrong: someone else typing into the same text or
 * removing the block, a paste past what a block holds, hostile text, Escape during an IME
 * composition, double clicks that panned or dragged, and leaving the page mid-edit. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  clickOnSelectedPlacesCaret,
  doubleClickMidWordPlacesCaret,
  doubleClickTypeEscape,
  enterOpensEditor,
  renameFrameInBand,
  typingReplacesSticky,
  undoInEditThenOnBoard,
} from "../../../storybook/harness/editingPlays.ts";
import {
  boardDragsKeepEdit,
  doubleClicksThatAreNotClicks,
  dragInsideEditorMovesNothing,
  editOpensReadable,
  entersAtZoom,
  escapeDuringComposition,
  hostileTextStaysText,
  hugePastes,
  leavingThePageKeepsText,
  middleDragOverEditorPans,
  panAndZoomMidEdit,
  pressUnderTextKeepsKeyboard,
  remoteEditMidEdit,
  remoteRemoveMidEdit,
} from "../../../storybook/harness/editingAdversityPlays.ts";
import {
  ctrlEqualsZoomsTheBoardWhileEditing,
  tabIndentsANote,
  tabStaysInTheField,
} from "../../../storybook/harness/editingKeysPlays.ts";
import { typeTabType } from "../../../storybook/harness/nextStickyPlays.ts";
import { leavingAnEditStillOpening } from "../../../storybook/harness/editOpeningPlays.ts";
import { resultsWhileTyping } from "../../../storybook/harness/noteResultsPlays.ts";
import { previewWhileEditing } from "../../../storybook/harness/notePreviewPlays.ts";
import { resultsFromTheEngine } from "../../../storybook/harness/noteSolvePlays.ts";
import { suggestionsWhileTyping } from "../../../storybook/harness/noteSuggestionsPlays.ts";
import { totalFromSolve } from "../../../storybook/harness/noteTotalPlays.ts";
import {
  solveColorsAtRest,
  solveColorsWhileTyping,
} from "../../../storybook/harness/noteTokensPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The editing stories: one sticky at 100% unless a story says otherwise.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Editing",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "sticky", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A note edited where it sits: its title and its lines in the kit's Note.
 */
export const NoteEditing: Story<BoardStoryArgs> = {
  name: "Note, editing",
  args: { kind: "note" },
  play: () => doubleClickTypeEscape("kind-note"),
};

/**
 * A note's live preview while it is edited (#1742, note.md section 18 item 3): every line off the
 * caret stays rendered, with its heading, bold, code, quote rule and divider drawn and its markers
 * hidden, and the caret's line shows its Markdown source; moving the caret swaps them.
 */
export const NoteLivePreview: Story<BoardStoryArgs> = {
  name: "Note, live preview while editing",
  args: { kind: "note" },
  play: () => previewWhileEditing("kind-note"),
};

/**
 * A note's results while it is edited (#490): `2 * 3 =` shows 6 as Solve answers, a line typed
 * under it keeps the 6, and a change to the line takes the 6 away until the next answer.
 */
export const NoteResultsWhileTyping: Story<BoardStoryArgs> = {
  name: "Note, results while typing",
  args: { kind: "note" },
  play: () => resultsWhileTyping("kind-note"),
};

/**
 * A note worked out by the real Solve Engine as it is typed (#1502, ADR-0157): the harness runs the
 * engine in a worker, so `2 * 3 =` shows 6, a sum of money typed under it shows its own answer and a
 * change to the first line gives the new one, with nothing set by the story.
 */
export const NoteResultsFromSolveEngine: Story<BoardStoryArgs> = {
  name: "Note, results from the Solve Engine",
  args: { kind: "note", solve: true },
  play: () => resultsFromTheEngine("kind-note"),
};

/**
 * Names and units offered as a word is typed in a note (ADR-0161): `flights` defined above is
 * offered first for `fl`, Down, Up and Enter put it in; `kilo` lists units, `kilom` narrows them,
 * and Escape closes only the list.
 */
export const NoteSuggestionsWhileTyping: Story<BoardStoryArgs> = {
  name: "Note, names and units offered while typing",
  args: { kind: "note" },
  play: () => suggestionsWhileTyping("kind-note"),
};

/**
 * A note colored by Solve's own token categories while it is edited (ADR-0162): `miles` as a
 * unit and `hex` as a function, as Solve reads them, and a comment in the kit's comment color.
 */
export const NoteSolveColors: Story<BoardStoryArgs> = {
  name: "Note, colored by Solve's categories",
  args: { kind: "note" },
  play: () => solveColorsWhileTyping("kind-note"),
};

/**
 * A note at rest colored by Solve's own token categories (ADR-0164): once the edit ends, its card
 * draws `miles` as a unit and `hex` as a function, as the editor did.
 */
export const NoteSolveColorsAtRest: Story<BoardStoryArgs> = {
  name: "Note, colored by Solve's categories at rest",
  args: { kind: "note" },
  play: () => solveColorsAtRest("kind-note"),
};

/**
 * A note's Total from Solve (ADR-0165): `2 km` and `300 m` show the Total `2.30 km` on the card's
 * Total strip once Solve answers with it, and none once an answer gives none.
 */
export const NoteTotalFromSolve: Story<BoardStoryArgs> = {
  name: "Note, Total from Solve",
  args: { kind: "note" },
  play: () => totalFromSolve("kind-note"),
};

/**
 * A sticky edited inside the sticky: "Hello world", Escape, Escape again.
 */
export const StickyEditing: Story<BoardStoryArgs> = {
  name: "Sticky, editing",
  play: () => doubleClickTypeEscape("kind-sticky"),
};

/**
 * A frame renamed in its band: the whole name selected, "Sprint 1", Enter.
 */
export const FrameRenaming: Story<BoardStoryArgs> = {
  name: "Frame, renaming",
  args: { kind: "frame" },
  play: () => renameFrameInBand("kind-frame", "Sprint 1"),
};

/**
 * A click on the selected sticky puts the caret where it was clicked.
 */
export const ClickOnSelected: Story<BoardStoryArgs> = {
  name: "Click on the selected sticky",
  tags: ["pixel-ratios"],
  play: () => clickOnSelectedPlacesCaret("kind-sticky"),
};

/**
 * A double click in the middle of "Pack" puts the caret before its "c", at device pixel ratios
 * 1, 1.5 and 2.
 */
export const DoubleClickMidWord: Story<BoardStoryArgs> = {
  name: "Double click mid-word",
  tags: ["pixel-ratios"],
  play: () => doubleClickMidWordPlacesCaret("kind-sticky", 2),
};

/**
 * The same at 400%, where each character is four times as wide on screen.
 */
export const DoubleClickMidWordAtFourHundredPercent: Story<BoardStoryArgs> = {
  name: "Double click mid-word at 400%",
  args: { zoom: 4 },
  tags: ["pixel-ratios"],
  play: () => doubleClickMidWordPlacesCaret("kind-sticky", 2),
};

/**
 * Enter on a selected sticky opens its text with the caret at the end.
 */
export const EnterOnSticky: Story<BoardStoryArgs> = {
  name: "Enter on a sticky",
  tags: ["pixel-ratios"],
  play: () => enterOpensEditor("kind-sticky", "text"),
};

/**
 * Enter on a selected frame opens its name, all of it selected.
 */
export const EnterOnFrame: Story<BoardStoryArgs> = {
  name: "Enter on a frame",
  args: { kind: "frame" },
  play: () => enterOpensEditor("kind-frame", "title"),
};

/**
 * Typing with a sticky selected replaces its text, as in the reference whiteboard.
 */
export const TypingOverSticky: Story<BoardStoryArgs> = {
  name: "Typing over a sticky",
  play: () => typingReplacesSticky("kind-sticky"),
};

/**
 * Undo inside the edit takes back typing; one board undo after it takes back the whole edit.
 */
export const UndoInEditThenBoard: Story<BoardStoryArgs> = {
  name: "Undo in the edit, then on the board",
  play: () => undoInEditThenOnBoard("kind-sticky"),
};

/**
 * A sticky edited at 20%: the camera eases until its text can be read.
 */
export const EditingAtTwentyPercent: Story<BoardStoryArgs> = {
  name: "Editing at 20%",
  args: { zoom: 0.2 },
  play: () => editOpensReadable("kind-sticky", true),
};

/**
 * A note edited at 300%: already readable, so the camera stays.
 */
export const EditingAtThreeHundredPercent: Story<BoardStoryArgs> = {
  name: "Editing at 300%",
  args: { kind: "note", zoom: 3 },
  play: () => editOpensReadable("kind-note", false),
};

/**
 * Entering an edit at 5%: the sticky is drawn by its editor and the camera eases to 100%.
 */
export const EnteringAtFivePercent: Story<BoardStoryArgs> = {
  name: "Entering at 5%",
  args: { zoom: 0.05 },
  play: () => entersAtZoom("kind-sticky", 1),
};

/**
 * Entering an edit at 34%, just below where the kit draws cards: the edited one is drawn.
 */
export const EnteringAtThirtyFourPercent: Story<BoardStoryArgs> = {
  name: "Entering at 34%",
  args: { zoom: 0.34 },
  play: () => entersAtZoom("kind-sticky", 1),
};

/**
 * Entering an edit at 35%, where the kit starts drawing cards.
 */
export const EnteringAtThirtyFivePercent: Story<BoardStoryArgs> = {
  name: "Entering at 35%",
  args: { zoom: 0.35 },
  play: () => entersAtZoom("kind-sticky", 1),
};

/**
 * Entering an edit at 100%: readable already, so the camera stays.
 */
export const EnteringAtHundredPercent: Story<BoardStoryArgs> = {
  name: "Entering at 100%",
  args: { zoom: 1 },
  play: () => entersAtZoom("kind-sticky", 1),
};

/**
 * Entering an edit at 400%, the furthest in: the camera stays.
 */
export const EnteringAtFourHundredPercent: Story<BoardStoryArgs> = {
  name: "Entering at 400%",
  args: { zoom: 4 },
  play: () => entersAtZoom("kind-sticky", 4),
};

/**
 * The wheel over the editor pans the board, and a zoom far out keeps the edit open.
 */
export const PanAndZoomMidEdit: Story<BoardStoryArgs> = {
  name: "Pan and zoom mid-edit",
  play: () => panAndZoomMidEdit("kind-sticky"),
};

/**
 * A middle drag over the editor pans the board, with the edit open and the keyboard in it.
 */
export const MiddleDragOverEditor: Story<BoardStoryArgs> = {
  name: "A middle drag over the editor",
  play: () => middleDragOverEditorPans("kind-sticky"),
};

/**
 * Middle and right drags on the board pan without ending the edit.
 */
export const BoardDragsMidEdit: Story<BoardStoryArgs> = {
  name: "Middle and right drags mid-edit",
  play: () => boardDragsKeepEdit("kind-sticky"),
};

/**
 * A press on the sticky under its text keeps typing in the edit.
 */
export const PressUnderText: Story<BoardStoryArgs> = {
  name: "A press under the text",
  play: () => pressUnderTextKeepsKeyboard("kind-sticky"),
};

/**
 * Double clicks with the hand tool, with a dragged second press and with the sticky tool.
 */
export const DoubleClicksThatAreNotClicks: Story<BoardStoryArgs> = {
  name: "Double clicks that panned or dragged",
  play: () => doubleClicksThatAreNotClicks("kind-sticky"),
};

/**
 * A drag inside the editor selects text and starts no gesture on the board.
 */
export const DragInsideEditor: Story<BoardStoryArgs> = {
  name: "A drag inside the editor",
  play: () => dragInsideEditorMovesNothing("kind-sticky"),
};

/**
 * Someone else types into the same text mid-edit: both land, and nothing is lost.
 */
export const SomeoneElseTypes: Story<BoardStoryArgs> = {
  name: "Someone else types into it",
  play: () => remoteEditMidEdit("kind-sticky"),
};

/**
 * Someone else removes the block mid-edit: the text is kept, and Restore brings it back.
 */
export const SomeoneElseRemoves: Story<BoardStoryArgs> = {
  name: "Someone else removes it",
  play: () => remoteRemoveMidEdit("kind-sticky"),
};

/**
 * A 1 MB paste is refused with a note; 200,000 characters land whole.
 */
export const HugePaste: Story<BoardStoryArgs> = {
  name: "A paste of 1 MB",
  args: { kind: "note" },
  play: () => hugePastes("kind-note"),
};

/**
 * Script-shaped and look-alike text is kept as typed and shown as text.
 */
export const HostileText: Story<BoardStoryArgs> = {
  name: "Script-shaped and look-alike text",
  play: () => hostileTextStaysText("kind-sticky"),
};

/**
 * Escape during an IME composition ends the composition, not the edit.
 */
export const EscapeDuringComposition: Story<BoardStoryArgs> = {
  name: "Escape during a composition",
  play: () => escapeDuringComposition("kind-sticky"),
};

/**
 * Leaving the page mid-edit keeps what was typed.
 */
export const LeavingThePage: Story<BoardStoryArgs> = {
  name: "Leaving the page mid-edit",
  args: { kind: "note" },
  play: () => leavingThePageKeepsText("kind-note"),
};

/**
 * Ctrl with = while a sticky is edited zooms the board, not the page, and keeps the edit (#138).
 */
export const ZoomWhileEditing: Story<BoardStoryArgs> = {
  name: "Zoom while editing",
  play: () => ctrlEqualsZoomsTheBoardWhileEditing("kind-sticky"),
};

/**
 * Tab in a note's text indents its line by two spaces; Shift+Tab takes them back (#138).
 */
export const TabIndentsNote: Story<BoardStoryArgs> = {
  name: "Tab indents a note",
  args: { kind: "note" },
  play: () => tabIndentsANote("kind-note"),
};

/**
 * Tab in a text block keeps the keyboard in it (#138); a shape's Tab adds a mind map child
 * (#166).
 */
export const TabStaysInText: Story<BoardStoryArgs> = {
  name: "Tab stays in a text block",
  args: { fixture: "text" },
  play: () => tabStaysInTheField("text-fixed"),
};

/**
 * Typing in a sticky, Tab, typing in the next one it makes to the right (#205).
 */
export const TabNextSticky: Story<BoardStoryArgs> = {
  name: "Tab makes the next sticky",
  play: () => typeTabType("kind-sticky", "Tab"),
};

/**
 * Shift+Tab makes the next sticky below (#205).
 */
export const ShiftTabNextSticky: Story<BoardStoryArgs> = {
  name: "Shift+Tab makes the next sticky below",
  play: () => typeTabType("kind-sticky", "Shift+Tab"),
};

/**
 * Ctrl+D makes the next sticky to the right, as Tab does (#205).
 */
export const CtrlDNextSticky: Story<BoardStoryArgs> = {
  name: "Ctrl+D makes the next sticky",
  play: () => typeTabType("kind-sticky", "Ctrl+D"),
};

/**
 * An edit asked for a block still on its way: Escape or a press away drops it, and keys typed
 * while it waits are typed into it once it arrives (#1377).
 */
export const EditStillOpening: Story<BoardStoryArgs> = {
  name: "Leaving an edit still opening",
  play: leavingAnEditStillOpening,
};
