/**
 * @module
 * The words of `board.block.add`, kept apart so the table of commands stays within its size, and
 * made for the kinds a build has on (#3980): an agent that reads the tool plans with what it can
 * add, so the sentences about a kind whose plugin is off, and its name in the list of kinds, are
 * left out.
 */
import { kindNouns } from "@notorious/model/blocks";

/**
 * The kinds nothing is left out for.
 */
const NONE: ReadonlySet<string> = new Set();

/**
 * What `board.block.add` says about a stamp, the kind its plugin may turn off.
 */
const STAMP_SENTENCE = "A stamp is a small " +
  "round mark placed anywhere, over a card or the empty board (48 by 48 as placed), naming " +
  "which in `style.stamp`: thumbs_up (unless named), thumbs_down, plus_one, check, cross, " +
  "heart, star, question, exclamation, or number_1 to number_9; it holds no text and never " +
  "turns, and who placed it is the block's creator. ";

/**
 * What `board.block.add` says about a table, the kind its plugin may turn off.
 */
const TABLE_SENTENCE = "A table may " +
  "take `table`, its columns, rows and view as a read gives them (board.table.add makes " +
  "one from names and values); no other kind takes one. ";

/**
 * What `board.block.add` says about a Mermaid diagram, the kind its plugin may turn off.
 */
const MERMAID_SENTENCE = "A Mermaid diagram (kind mermaid) " +
  "holds the Mermaid source of the diagram it draws as its `text`, at most 50,000 " +
  'characters of plain text such as "flowchart LR\\n  a --> b" (480 by 320 unless ' +
  "sized); it never turns, a read answers its source as its text, and " +
  "board.mermaid.export answers its drawing. ";

/**
 * What `board.block.add` tells an agent when the kinds in `without` are off in this build: every
 * kind it can add and the rules of the kinds that are on, and nothing of those that are off.
 * With none left out it is the description a registry holds.
 */
export function blockAddDescription(without: ReadonlySet<string> = NONE): string {
  // The rules of each kind a plugin may turn off are a sentence of its own, left out with the kind;
  // the rest of the description holds for every build.
  return `Adds ${kindNouns(without)} at a place on the board, optionally inside a frame. It ` +
    "draws above " +
    "every block of its band (frames under everything else), or where its z key says. A " +
    "board link takes `target`, the id of the board it opens, a board of this vault other " +
    "than this one and, for an agent limited to some boards, one of them (not_allowed " +
    "otherwise); no other kind takes one. A frame may take `preset` (its format, as " +
    "board.frame.preset lists them; the size is still `w` and `h`), `contentHidden`, " +
    "`clip` and `frameOrder` (its place in the order of frames, a stacking key); no other kind " +
    "takes them. A frame's name is drawn above its top edge: leave 120 free above a frame, or " +
    "a block there hides the name. A shape, a text block or an image may take `rotation`, in " +
    "degrees clockwise about its center; no other kind turns. A shape or an image may take " +
    "`flipX` and `flipY`, true to draw it mirrored left to right or top to bottom; no other " +
    "kind flips. A shape names its outline in " +
    "`style.shape` " +
    '(rectangle unless named, such as { "shape": "rhombus" }) and holds at most 6,000 ' +
    "characters of text. A drawing needs `points`: x, y (board units from its top left " +
    "corner) and pen pressure (0 to 1) for each of 1 to 10,000 points, and draws them scaled " +
    "into its box; `style.pen` is `pen` or `highlighter`, `style.border` its ink and " +
    "`style.borderWidth` its line's width; no other kind takes points. An image needs `image`: " +
    "the asset holding its picture (`<id>.<ext>`) and the picture's width and height " +
    "in pixels; its `text` is its alt text (at most 1,000 characters) and its `title` its " +
    "caption, and no other kind takes a picture. A link card needs `href`, the web page or " +
    "email address it stands for, and keeps it; its `title` names the page. " +
    (without.has("stamp") ? "" : STAMP_SENTENCE) +
    (without.has("table") ? "" : TABLE_SENTENCE) +
    (without.has("mermaid") ? "" : MERMAID_SENTENCE) +
    "A sticky, a text block or a shape may take " +
    "`marks` and a text block `lines`, as board.text.format and board.text.list set them, " +
    "line 0 being the first. Any block may name the `layer` it goes on (Default when left " +
    "out); a block in a frame or a group is on its holder's layer whatever it names.";
}
