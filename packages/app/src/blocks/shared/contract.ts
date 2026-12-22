/**
 * @module
 * The contract between the app and a kind's view module (docs/architecture/block-modules.md,
 * the view, in the app). A kind's folder exports one `BlockKindView`: its card, its editing,
 * the tool that adds it, and `mount`, which starts the kind's instance when
 * the selection first holds a block of the kind. The instance is the kind's own lifecycle, a
 * micro frontend: its state, its toolbar items and its menu rows, from mount to unmount. A
 * kind's folder imports only its own folder and this one, so everything it may use is here.
 *
 * ```mermaid
 * flowchart LR
 *   VIEW["BlockKindView<br/>card, editing, tool"] -->|"mount(context)"| INSTANCE["KindInstance<br/>items, rows, edit hooks"]
 *   CONTEXT["BlockContext<br/>blocks, run, edit, say"] --> INSTANCE
 *   INSTANCE -->|"menuRows, toolbarSections"| SCREEN["Board screen: menu, toolbar"]
 *   SCREEN -->|"ActionTarget: a command, an edit"| CONTROLLER["Board controller"]
 * ```
 */
import type { BoardMessage } from "../../boardMessage.ts";
import type { ComponentType } from "react";
import type { PastedSticky } from "@notorious/commands";
import type { LineResult, Point, SceneBlock, Tool } from "@notorious/canvas";
import type {
  AppCommandName,
  BoardLinkWindowCommandName,
  ClearContentCommandName,
  EditCommandName,
  GroupEntryCommandName,
  NoteFitCommandName,
  NoteMarkdownCommandName,
  SelectionCommandName,
  ViewCommandName,
} from "@notorious/commands";
import type {
  BlockDefinition,
  BlockKind,
  BlockStyle,
  FramePreset,
  Size,
} from "@notorious/model/blocks";
import type { NuiFlyoutSection, ToolRailProps } from "@notorious/ui/kit";
import type { ThemeName } from "@notorious/ui";
import type {
  BlockEditorProps,
  EditField,
  EditOutcome,
  EditRequest,
  EditSession,
} from "./editingContract.ts";
import type { ToolbarSection } from "./toolbarItem.ts";

export type { DrawnCard, LineResult, Point, SceneBlock, TableCovers } from "@notorious/canvas";
export type { BlockDefinition, BlockKind } from "@notorious/model/blocks";
export type { NuiTone } from "@notorious/ui/kit";
export type * from "./editingContract.ts";
export type {
  ChoiceSubmenu,
  CommandAction,
  ControlAction,
  ControlChoice,
  ControlEnabled,
  ControlKind,
  ControlState,
  EditedText,
  FormatState,
  KindPopover,
  ListFormats,
  MarkColorItem,
  MarkdownFormats,
  MenuLibrary,
  PopoverProps,
  PopoverView,
  SectionMode,
  SelectedCell,
  SelectionView,
  StyleItem,
  StylePanel,
  ToolbarControl,
  ToolbarSection,
} from "./toolbarItem.ts";

/**
 * One of the vault's brand colors as a tool's flyout offers it (#1708, ADR-0182).
 */
export interface FlyoutBrandColor {
  /**
   * The color's name, its swatch's words ("Acme blue").
   */
  readonly name: string;
  /**
   * The color, `#rrggbb` in lower case.
   */
  readonly hex: string;
}

/**
 * One choice in a tool's flyout beside the rail (a frame preset, a sticky color): picking it
 * picks the tool and shows the choice on the rail's slot, and the slot remembers it.
 */
export interface ToolVariant {
  /**
   * Which choice it is, the same across releases, since the last one picked is kept.
   */
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  /**
   * The key shown beside it in the flyout, when it has one; it also picks the tool with this
   * choice (a shape's R and O, #63).
   */
  readonly key?: string;
  /**
   * The flyout section it is listed in, after a rule; the first section, with no
   * name, when left out.
   */
  readonly section?: string;
  /**
   * A flyout section with no name: choices that share a cluster are one section, set apart from
   * the others by a rule, and no heading is drawn (the reference whiteboard's Shapes and lines
   * flyout has three of them, and no words between). Takes the place of `section` when given.
   */
  readonly cluster?: string;
  /**
   * Whether it is drawn as a tile, its icon over its name, three to a row (a frame preset, #86);
   * a row of icon, name and key when left out.
   */
  readonly tile?: boolean;
  /**
   * With `tile`: a compact tile, 44 by 46 with its label at 14, three to a row in a flyout 184 wide
   * (the Frame presets, parity/rail/frame.md); the flyout is marked `data-tiles="compact"`.
   */
  readonly compact?: true;
  /**
   * The category the slot's library lists it under (a shape's Basic or Flowchart, #131): a slot
   * with a choice that names one has a library, which its flyout's More row opens. Listed in no
   * library when left out.
   */
  readonly category?: string;
  /**
   * Other words that find it in the library's search ("diamond" for a rhombus), besides its name.
   */
  readonly keywords?: readonly string[];
  /**
   * False for a choice listed in the library alone, not in the flyout; in the flyout when left
   * out.
   */
  readonly flyout?: false;
  /**
   * A tool of its own the choice picks, rather than the kind's add tool with the choice: the
   * eraser in the Pen flyout (#201). The slot lights for it, and its key picks it.
   */
  readonly tool?: Tool;
  /**
   * The held feature (ADR-0421) the choice belongs to, by its id: the choice is offered only while
   * that feature is on. Every choice is offered when left out.
   */
  readonly feature?: string;
}

/**
 * The More tools panel's groups, in its order (fiveStars 07, the reference whiteboard's More tools
 * panel).
 */
export const TOOL_GROUPS = ["essentials", "formats", "diagramming", "media"] as const;

/**
 * One of the More tools panel's groups.
 */
export type ToolGroup = (typeof TOOL_GROUPS)[number];

/**
 * The tool that adds the kind: its slot on the tool rail (ADR-0051), its row in the board's menu
 * and its key.
 */
export interface AddTool {
  /**
   * The key that picks the tool, a chord as on Windows from the settled key map ("D").
   */
  readonly key: string;
  /**
   * Where the key picks the tool: with nothing selected or not (`board`, the default), or only
   * with nothing selected (`canvas`), when a selection gives the key another meaning (F frames
   * the selection, #74).
   */
  readonly keyWhen?: "board" | "canvas";
  /**
   * The slot's place on the rail in the reference whiteboard's order
   * (docs/research/canvas-shortcut-map.md, Tools): 1 Select and Hand, 2 Note, 3 Sticky note, 4
   * Text, 5 Shapes, 6 Line, 7 Pen, 8 Frame, 9 Table, 10 Mind map, 11 Image, 12 Link, 13 Comment;
   * the Comment slot sits at 7.5 and the Stamp slot after it at 7.6 (#1310).
   */
  readonly railPlace: number;
  readonly icon: string;
  /**
   * The tool's name on the rail ("Note").
   */
  readonly label: string;
  /**
   * The choices its flyout offers, when it has any.
   */
  readonly variants?: readonly ToolVariant[];
  /**
   * The name of the flyout's last row, which opens the slot's library of every choice that names
   * a category ("More shapes", #131); "More" when left out on a slot with a library.
   */
  readonly library?: string;
  /**
   * The name of the flyout's last row that opens Bulk mode (#655), a field where each line typed
   * becomes one sticky; only the sticky's tool has it.
   */
  readonly bulk?: string;
  /**
   * The name of the flyout's row that turns the device's Smart drawing preference on or off
   * (#168), shown with On or Off; only the pen's tool has it.
   */
  readonly smart?: string;
  /**
   * Whether the flyout shows the tool's three presets, their editor and the pressure switch
   * (#1100); only the pen's tool has them.
   */
  readonly presets?: boolean;
  /**
   * The kit ToolRail's own flyout the choices fill, when the kit's rail draws one beside a tool
   * of this kind's id (ADR-0076); without it a slot's flyout is a kit ToolFlyout beside its
   * button.
   */
  readonly kitFlyout?: NonNullable<ToolRailProps["flyout"]>;
  /**
   * Whether this kind's slot also holds the line tool's presets, as the reference whiteboard's
   * Shapes and lines does (fiveStars 02): the rail folds its Line slot into this one.
   */
  readonly holdsLines?: boolean;
  /**
   * The More tools panel's group this kind's tool is listed under (fiveStars 07, the reference
   * whiteboard's Formats, Essentials, Diagramming and Media); Essentials when absent.
   */
  readonly group?: ToolGroup;
  /**
   * One line saying what the tool makes, in the language shown, for the More tools panel's row
   * and its search (fiveStars 07).
   */
  readonly description?: string;
  /**
   * Where the point pressed falls inside a new block, in board units from its top left corner
   * (a text block's caret, just inside it); the block's middle when left out.
   */
  readonly origin?: Point;
  /**
   * The style a block starts with when the tool's drag drew its width (a text block's fixed
   * width, #171); none when left out.
   */
  readonly drawnStyle?: BlockStyle;
  /**
   * The style a block the tool adds starts with for the flyout choice in use (a shape's outline,
   * #63), by a click or a drag; none when left out or for no choice.
   */
  addStyle?(variant: string | undefined): BlockStyle | undefined;
  /**
   * The preset a block the tool adds is made at for the flyout choice in use, and its size (a
   * frame's A4, #86): a click places that size with its top left corner at the pointer, and the
   * pointer shows its outline before the click; undefined for no preset, when a click places
   * the kind's own size about the pointer. A drag draws any size, with no preset.
   */
  addPreset?(
    variant: string | undefined,
  ): { readonly preset: FramePreset; readonly size: Size } | undefined;
  /**
   * The size a block the tool adds by a click is made at for the flyout choice in use, about the
   * pointer, which the pointer shows in the block's fill before the click (a sticky's S, M or L,
   * #150); the kind's own size, shown by nothing, when left out.
   */
  addSize?(variant: string | undefined): Size | undefined;
  /**
   * The text a block the tool adds starts with for the flyout choice in use (a diagram's starter
   * source, #1905), by a click or a drag; the kind's own starting text when left out or for no
   * choice.
   */
  addText?(variant: string | undefined): string | undefined;
  /**
   * The flyout's sections for the choice in use, in the theme shown, in place of one made from
   * `variants`: a flyout whose items depend on the choice (a sticky's swatches keeping its size,
   * #150), with the vault's brand colors to offer first (#1708, ADR-0182).
   */
  flyout?(
    variant: string | undefined,
    theme: ThemeName,
    brand?: readonly FlyoutBrandColor[],
  ): NuiFlyoutSection[];
  /**
   * Whether the tool takes `variant` as a choice although `variants` does not list it: one made
   * from a vault's brand color (a sticky in it, #1708), which no fixed list can hold. None when
   * left out.
   */
  accepts?(variant: string): boolean;
  /**
   * The item the flyout shows as current for the choice in use, when it is not the choice itself.
   */
  flyoutValue?(variant: string | undefined): string;
  /**
   * The color the slot's glyph is filled in for the choice in use, as CSS (a sticky's color,
   * #150); the glyph as drawn when left out.
   */
  tint?(variant: string | undefined): string;
  /**
   * The slot's tooltip and accessible name stay the tool's own (Shapes and lines, Create freehand
   * drawings), whatever choice its glyph shows, as the reference whiteboard's rail names them
   * (parity/rail/shapes.md).
   */
  readonly named?: true;
  /**
   * The color and size the stickies a paste or Bulk mode makes take for the choice in use (#655):
   * the slot's color and size, or the kind's own for a choice that names none. Only the sticky's
   * tool has it; the board reads it when it pastes stickies, so with the stickies plugin off they
   * take the sticky's own color and size.
   */
  pasted?(variant: string | undefined): PastedSticky;
}

/**
 * The props a kind's read-only card gets: the block, its Solve results and the Total its Solve
 * worker worked out, never the drawn card, whose identity changes when the card moves or is
 * selected.
 */
export interface CardBodyProps {
  readonly block: SceneBlock;
  readonly results: readonly LineResult[];
  /**
   * The note's Total as its Solve worker worked it out (ADR-0165); absent when it has none.
   */
  readonly total?: string;
  /**
   * Whether someone else changed the card since the person last looked, while it was collapsed
   * (ADR-0166): a kind that can show it marks its header. Absent when not.
   */
  readonly activity?: boolean;
}

/**
 * How the kind's card sits in the card layer.
 */
export interface CardPresentation {
  /**
   * The card, read only: the kit's Note, Sticky or Frame, wrapped in `memo`.
   */
  readonly Body: ComponentType<CardBodyProps>;
  /**
   * Board units above the block's top where the card starts (-24 for a frame's name band).
   */
  readonly offsetTop: number;
  /**
   * Whether the card's drawn height goes back to the scene, for a card that grows with its
   * text.
   */
  readonly measuresHeight: boolean;
  /**
   * Whether the block's stored height is a minimum its content can pass (a note, ADR-0087): the
   * card is drawn at least as tall as the scene draws it, and the height its content needs, not
   * the height it is drawn at, goes back to the scene; never when left out.
   */
  readonly heightIsMinimum?: boolean;
  /**
   * Whether the card draws a header above it that holds its actions (a link card's, as the
   * reference whiteboard's widget header does): a block of the kind selected alone shows no
   * floating toolbar, since its header is its toolbar. Left out, the floating toolbar shows as for
   * every kind.
   */
  readonly headerIsToolbar?: boolean;
  /**
   * Whether the parts a card whose height is a minimum lays out are the same elements whatever
   * its block holds (a table's one frame, #1409), so the layer watches their size once rather than
   * again on every change of the block; watched again on every change when left out.
   */
  readonly steadyParts?: boolean;
  /**
   * Whether the card is as wide as its text rather than its block, its drawn width going back to
   * the scene too (an auto-width text block, ADR-0079); never when left out.
   */
  readonly autoWidth?: (block: SceneBlock) => boolean;
}

/**
 * How the kind edits its text where it sits, at every zoom. Every kind with a title or a body
 * has one.
 */
export interface BlockEditing {
  /**
   * The editor: the kind's kit part in its editing state with the shared fields inside it,
   * drawn in place of the card while the edit is open.
   */
  readonly Editor: ComponentType<BlockEditorProps>;
  /**
   * Loads the editor ahead of the first edit, for an editor loaded on first use (#95,
   * ADR-0122): the board calls it when it is idle, so the first edit draws at once. Never
   * rejects; an editor that is no module of its own leaves it out.
   */
  preload?(): Promise<void>;
  /**
   * The fields the kind edits.
   */
  readonly fields: readonly EditField[];
  /**
   * What Enter on the selected block opens. What a key typed with it selected opens and whether a
   * new block opens at all are the kind's interaction row's (`typing` and `onCreate`, ADR-0417),
   * read by `entryRequests.ts`, never the view's.
   */
  readonly onEnter: EditRequest;
  /**
   * What a double click, or a click on the block selected alone, at a board point opens: the
   * caret at that point, or for a name all of it selected.
   */
  onPointer(at: Point): EditRequest;
  /**
   * The body's type size in board units for this block, to zoom in when it would be too small
   * to read, or null for text drawn at one size on screen at every zoom (a frame's name), which
   * never needs the view to move. Per block, because a sticky's type shrinks as its text grows.
   */
  textSize(block: SceneBlock): number | null;
  /**
   * Whether the block's stored size follows its text: when an edit ends, the size its card was
   * drawn at is sent with the edit's last change, as part of it (a text block, ADR-0079). Never
   * when left out.
   */
  readonly sizesToText?: boolean;
  /**
   * Whether the block is removed when an edit leaves every field it edits blank (only spaces,
   * line breaks or characters that draw nothing): a text block, which would otherwise be an
   * invisible box nobody can select (#172). The removal is part of the edit's undo step, and
   * cancels out a block added just for this edit. Never when left out: a sticky or a note stays.
   */
  readonly removesWhenEmpty?: boolean;
}

/**
 * A registered command's name: a literal union built from the command tables, so a row naming
 * a command that does not exist fails to compile. A view command (the tool, the
 * view, the grid, the export dialog) runs on the board's own screen (ADR-0051), and a selection
 * command (Select all) on the person's own selection (ADR-0101).
 */
export type CommandName =
  | EditCommandName
  | ClearContentCommandName
  | GroupEntryCommandName
  | NoteMarkdownCommandName
  | NoteFitCommandName
  | BoardLinkWindowCommandName
  | AppCommandName
  | ViewCommandName
  | SelectionCommandName
  | TagCommand
  | TableCommand
  | TableFileCommand
  | PluginRowCommand
  | FrameCommand
  | PresentCommand
  | ImageCommand
  | GroupCommand
  | ConnectorCommand;

/**
 * The tables plugin's commands, which its toolbar, its menus and its cell editor run (ADR-0389).
 * The plugin package declares each (`@notorious/plugin-tables/commands`); they are named here so
 * a row stays a literal union, and the registry refuses each by name while the plugin is off.
 */
export type TableCommand =
  | "board.table.add"
  | "board.table.column.add"
  | "board.table.column.update"
  | "board.table.column.move"
  | "board.table.column.remove"
  | "board.table.row.add"
  | "board.table.row.move"
  | "board.table.row.remove"
  | "board.table.cells.set"
  | "board.table.sort"
  | "board.table.filter"
  | "board.table.group"
  | "board.table.layout"
  | "board.table.row.files"
  | "board.table.row.cover"
  | "board.table.row.attach"
  | "board.table.row.file.move"
  | "board.table.row.file.remove";

/**
 * The tables plugin's view commands for a row's files, which its Files menu and popover run
 * (ADR-0400): Attach files and Download. The plugin package declares each; they are named here so
 * a row stays a literal union.
 */
export type TableFileCommand = "app.table.row.attach" | "app.table.file.download";

/**
 * The commands of plugin packages that a shared menu's rows run, shown only while the plugin is
 * on (`pluginRows.ts`): the export extras plugin's Copy as image, the selection menu's row, the
 * comments plugin's Add comment, the board's and a block's right-click menus' and the selection
 * toolbar's row (#208), and the templates plugin's Save style as preset and Apply preset, the
 * selection menu's rows (#223), and Save as template and Templates, the selection menu's and the
 * board menu's rows (#228, ADR-0380), and the arranging plugin's align, distribute, tidy,
 * separate and layout (the Align section and the Layout menu) and arrange and flip (the selection
 * menu's rows, ADR-0376), and the shapes plugin's switch, its toolbar's shape type (#114). The
 * plugin package declares each (ADR-0364); they are named here so a row stays a literal union.
 * The layers plugin's Move to layer is the rows of Arrange's submenu (ADR-0377). The AI agent
 * plugin's Ask an agent is the selection toolbar's last item (#107, ADR-0382). The stickies
 * plugin's shape and size are its toolbar's rows (#1544). The sub boards
 * plugin's New sub board is a board link's way to make a card (`MakeRow`, ADR-0395). The Solve
 * plugin's Help is a note's toolbar's last item, shown once the plugin registers it.
 * The diagrams plugin's Copy source is a diagram's own menu row (#1905).
 */
export type PluginRowCommand =
  | "app.selection.copy_image"
  | "solve.help.open"
  | "app.comment.add"
  | "app.selection.save_style_preset"
  | "app.selection.apply_style_preset"
  | "app.save_template.open"
  | "app.templates.open"
  | "board.block.align"
  | "board.block.distribute"
  | "board.block.tidy"
  | "board.block.match_size"
  | "board.block.separate"
  | "board.block.layout"
  | "app.selection.arrange"
  | "app.selection.flip"
  | "app.selection.move_to_layer"
  | "app.chat.open"
  | "board.shape.switch"
  | "board.sticky.shape"
  | "board.sticky.size"
  | "app.board.new_sub_board"
  | "app.mermaid.copy_source";

/**
 * The frames plugin's board commands (#1544, ADR-0387) and the person's frame view commands
 * (ADR-0396): its own toolbar and menu rows run them, and so do the core's Frames panel, the
 * selection menu's Create frame and Remove frame, keep contents, which follow the plugin's switch. The plugin package declares each; they are named here so a
 * row stays a literal union.
 */
export type FrameCommand =
  | "board.frame.preset"
  | "board.frame.wrap"
  | "board.frame.fit"
  | "board.frame.hide"
  | "board.frame.show"
  | "board.frame.clip"
  | "board.frame.reorder"
  | "board.frame.organize"
  | "board.frame.unwrap"
  | "app.selection.frame"
  | "app.selection.unwrap"
  | "app.selection.collapse_in_frame"
  | "app.frames.toggle"
  | "app.frames.view"
  | "app.frame.show"
  | "app.frame.next"
  | "app.frame.previous"
  | "app.frame.add_after";

/**
 * The images plugin's board command its toolbar's Size menu runs (#1896): images at their original
 * size or half of it. The plugin package declares it; it is named here so a row stays a literal
 * union, and the registry refuses it by name while the plugin is off.
 */
export type ImageCommand = "board.image.size";

/**
 * The presentations plugin's command a frame's toolbar runs (#1893): Present from here starts the
 * presentation at the selected frame. The plugin package declares it; it is named here so a row
 * stays a literal union, and the registry refuses it by name while the plugin is off.
 */
export type PresentCommand = "app.view.present";

/**
 * The groups plugin's commands (#1544, ADR-0392): the selection menu's Group and Ungroup rows, the
 * shared toolbar's Group section and the plugin's own Ungroup section run the view commands, and
 * the JSON Canvas import groups what it read with the board edit, each following the plugin's
 * switch. The plugin package declares each; they are named here so a row stays a literal union.
 */
export type GroupCommand =
  | "board.block.group"
  | "board.block.ungroup"
  | "app.selection.group"
  | "app.selection.ungroup";

/**
 * The connectors plugin's commands (ADR-0393), which the line's toolbar and menu, the selection
 * menu's Connect, the canvas's gestures and the label editor run. The plugin package declares each
 * (`@notorious/plugin-connectors/commands`); they are named here so a row stays a literal union, a
 * test proves the union equal to the plugin's own names, and the registry refuses each by name
 * while the plugin is off.
 */
export type ConnectorCommand =
  | "board.connector.add_many"
  | "board.block.connect_near"
  | "board.block.add_connected"
  | "board.connector.reconnect"
  | "board.connector.style"
  | "board.connector.look"
  | "board.connector.label"
  | "board.connector.insert_block"
  | "board.connector.waypoints.set"
  | "board.connector.float"
  | "board.connector.reverse"
  | "board.connector.check"
  | "board.mindmap.add"
  | "board.mindmap.read"
  | "board.mindmap.child"
  | "board.mindmap.sibling"
  | "board.mindmap.reparent"
  | "board.mindmap.promote"
  | "board.mindmap.collapse"
  | "board.mindmap.reorder"
  | "board.mindmap.layout"
  | "board.mindmap.color"
  | "board.mindmap.reparent"
  | "board.mindmap.layout"
  | "board.mindmap.color"
  | "board.flow.read"
  | "board.graph.read"
  | "app.connector.set_default"
  | "app.line.label"
  | "app.view.connector_preview_style";

/**
 * The tags plugin's commands that a sticky's Tags popover runs through the core's style ports
 * (`StylePorts.runTags`, #231). The plugin package declares them (ADR-0364); they are named here
 * so the ports stay a literal union.
 */
export type TagCommand =
  | "board.block.tag"
  | "board.block.untag"
  | "board.tag.rename"
  | "board.tag.remove";

/**
 * What the page does itself for the board menu's Add rows: adding a block at a point runs
 * `board.block.add` once the page has made the block's id, size and title.
 */
export type ViewAction = { readonly view: "add"; readonly kind: BlockKind; readonly at: Point };

/**
 * What a toolbar item or menu row does: run one registered command, the same command once per
 * input as one change, open an edit, open a submenu, or a view action of the board's own menu.
 * Opening an edit or a submenu changes no board data, so it is not a command.
 */
export type ActionTarget =
  | { readonly command: CommandName; readonly input: unknown }
  | { readonly command: CommandName; readonly each: readonly unknown[] }
  | { readonly edit: EditRequest }
  | { readonly items: readonly MenuRow[] }
  | ViewAction;

/**
 * One row of the right-click menu.
 */
export interface MenuRow {
  /**
   * Which row it is, the same for every kind that offers it, so a selection of several kinds
   * shows a row once.
   */
  readonly id: string;
  /**
   * Drawn as a labeled row under a grid of glyphs (Align's Tidy up, #1737), not as a glyph.
   */
  readonly listed?: true;
  readonly label: string;
  readonly icon?: string;
  /**
   * An emoji drawn in place of an icon (the reaction picker, #232); `label` is its name, which a
   * search matches and a screen reader reads.
   */
  readonly emoji?: string;
  /**
   * A color drawn in place of an icon in a grid (a label's Text color, #108): a palette color's
   * name, `#rrggbb`, or `auto` for the theme's text color; `label` is its name.
   */
  readonly swatch?: string;
  readonly kbd?: string;
  readonly danger?: boolean;
  /**
   * Why the row cannot run now; the row is dimmed with this on a line under its label (#682).
   */
  readonly disabled?: string;
  /**
   * A row that is on or off shows a check: a checkbox row, or a toggle folded
   * from the toolbar.
   */
  readonly checked?: boolean;
  readonly does: ActionTarget;
}

/**
 * Everything a kind's module may do to the board: the one door it gets.
 */
export interface BlockContext<K extends BlockKind = BlockKind> {
  readonly kind: K;
  /**
   * The selected blocks of this kind, as they are now: one array per sync, made when first read.
   */
  blocks(): readonly SceneBlock[];
  /**
   * Runs one registered command on the board; false when it was refused.
   */
  run(command: CommandName, input: unknown): Promise<boolean>;
  /**
   * Opens an edit on one of the kind's blocks.
   */
  edit(id: string, request: EditRequest): void;
  /**
   * The name of who else holds a lock on a block, or undefined.
   */
  lockedBy(id: string): string | undefined;
  /**
   * Shows the person a message.
   */
  say(message: BoardMessage): void;
}

/**
 * A kind's running instance: its own state, its rows and its part in editing, from mount to
 * unmount. Every hook may throw; the instances catch it and the board stays usable.
 */
export interface KindInstance {
  /**
   * The selected blocks of the kind changed, which ones or what they hold. Called at most once
   * a frame; the instance reads `context.blocks()` only if it needs them.
   */
  changed(): void;
  /**
   * The kind's toolbar sections while it is mounted: its view's sections, or fewer when its
   * state says so. The same array until the instance's state changes. Sections in `text` mode
   * show only while one of the kind's blocks is edited.
   */
  toolbarSections(): readonly ToolbarSection[];
  /**
   * The kind's own right-click rows. The same array until the instance's state changes.
   */
  menuRows(): readonly MenuRow[];
  editStart(session: EditSession): void;
  editEnd(session: EditSession, outcome: EditOutcome): void;
  /**
   * The selection no longer holds the kind, its blocks were removed, or the board closed.
   */
  unmount(): void;
}

/**
 * A registered command with its input, as a view runs it for a block.
 */
export interface CommandCallOf {
  readonly command: CommandName;
  readonly input: unknown;
}

/**
 * A way to make a kind that has no add tool of its own (a board link's New sub board and Link a
 * board, ADR-0072): offered in the tool rail's More blocks flyout, the board's right-click Add
 * menu and the empty board's More list. Its command takes `{ at }`, the board point to place the
 * new block at, or no point for the middle of the view.
 */
export interface MakeRow {
  /**
   * Which way it is, the same across releases.
   */
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  /**
   * A line saying what it makes, for the lists that show one.
   */
  readonly description: string;
  readonly command: ViewCommandName | PluginRowCommand;
}

/**
 * One kind's view.
 */
export interface BlockKindView<K extends BlockKind = BlockKind> {
  readonly kind: K;
  readonly definition: BlockDefinition<K>;
  /**
   * The tool that adds the kind, or null for a kind made through commands of its own rather than
   * by a press on the board: a board link is made by New sub board and Link a board (#417), since
   * it needs the board it links to. A kind with none has no slot on the rail and no Add row.
   */
  readonly tool: AddTool | null;
  readonly card: CardPresentation;
  readonly editing: BlockEditing | null;
  /**
   * What a double click on a block of the kind, or Enter with it selected alone, runs when the
   * kind has no text to edit: a board link opens its board (ADR-0072). Null for a kind whose
   * double click and Enter open an edit.
   */
  readonly opens: ((block: SceneBlock) => CommandCallOf) | null;
  /**
   * The ways to make the kind beyond its add tool, each a registered command; none for most.
   */
  readonly makes: readonly MakeRow[];
  /**
   * The toolbar sections the kind may offer, checked when the registry loads: a section id that
   * another kind declares with a different shape, or a control naming no command, fails there.
   */
  readonly toolbar: readonly ToolbarSection[];
  /**
   * The most its context toolbar is wide at 100%, in pixels: the reference whiteboard's bar for the
   * kind plus at most 10% (#1794). The bar moves its least wanted sections into More until it fits,
   * so every control stays a command; left out, the bar is held only by the room it has.
   */
  readonly toolbarWidth?: number;
  /**
   * Whether a block's text fits inside it at a fixed type size, for a kind whose box keeps its
   * size while its text does not (a sticky): the size menu dims the sizes that would overflow it
   * (#217). Left out by a kind whose box grows with its text.
   */
  readonly fitsAtSize?: (block: SceneBlock, size: number) => boolean;
  /**
   * The words of Select similar's row that matches by kind, for `blocks`, all of the kind: a
   * stamp's names the stamp they are, "All thumbs up stamps", since a stamp matches by its stamp
   * (#1310). Left out by a kind whose row says "All" and its plural.
   */
  readonly similarWords?: (blocks: readonly SceneBlock[]) => string;
  /**
   * The name a screen reader hears for a block of the kind, from its index fields alone, so a
   * pointed block is named before its content loads (ADR-0406 §9, ADR-0434): a table's title, say.
   * Left out, or empty, the mirror names it by its title, its first line or its kind's noun.
   */
  readonly accessibleName?: (block: SceneBlock) => string;
  /**
   * A short summary a screen reader hears after the name, from the index fields alone: "Table, 12
   * rows" or "Mind map, 40 ideas". Left out, or empty, the mirror says only where the block is.
   */
  readonly accessibleSummary?: (block: SceneBlock) => string;
  /**
   * What the live region says, whole, when it changes while the block is the one selected, for a
   * fact that is not a count and is not in the name's own changes: a shape's outline, "Shape,
   * Oval". Left out, the region says the kind's summary and what a frame holds, as it does.
   */
  readonly accessibleChange?: (block: SceneBlock) => string;
  /**
   * Starts the kind's instance when the selection first holds a block of the kind.
   */
  mount(context: BlockContext<K>): KindInstance;
}
