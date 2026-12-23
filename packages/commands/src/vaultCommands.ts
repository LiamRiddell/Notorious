/**
 * @module
 * The vault commands, which change the vault's tree (its projects and boards), and the app
 * commands, which change which vault is open. The core runs both. Agents are offered the
 * vault commands when their scope is the whole vault; app commands are the person's alone,
 * since an agent never switches the vault out from under them.
 */
import type { AppCommand, VaultCommand } from "./registry.ts";
import {
  boolean,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
} from "./schema.ts";
import { FIELDS } from "./boardCommandInputs.ts";
import {
  EXPORT_AREA,
  IMAGE_BACKGROUND,
  IMAGE_SCALES,
  IMAGE_THEME,
  IMAGE_WIDTH,
} from "./renderCommands.ts";
import { VAULT_SEARCH } from "./vaultSearch.ts";
import { VAULT_CONTENT_ADD } from "./contentAddCommand.ts";
import { VAULT_CONTENT_READ } from "./contentReadCommands.ts";
import { ASSET_COMMANDS } from "./assetCommands.ts";
import { RECIPE_COMMANDS } from "./recipeCommands.ts";
import { RECIPE_ID } from "@notorious/protocol/recipe";
// The protocol's shared patterns, not the model's: the model's main entry loads Loro, which the
// page cannot run, and the page imports these commands.
import {
  BOARD_CAMERA,
  BOARD_EXPORT_FORMATS,
  BOARD_ID_PATTERN,
  BOARD_PREVIEW_FIELDS,
  DEVICE_STATE_KEY,
  ENTRY_ICON_PATTERN,
  ENTRY_TONE_PATTERN,
  IMAGE_DATA,
  LAST_STYLE,
  LAST_STYLE_KIND,
  MAX_DEVICE_TEXT,
  MAX_ENTRY_ICON,
  MAX_HREF,
  MAX_LOCK_BLOCKS,
  MY_COLOR,
  PEN_PRESET_COLOR,
  PEN_PRESET_SLOT,
  PEN_PRESET_TOOL,
  PEN_PRESET_WIDTH,
  PREFERENCE_NAMES,
  PREVIEW_LOOK,
  RETENTION_CHOICES,
  ROW_FILE_ASSET_PATTERN,
  ROW_FILE_DATA,
  ROW_FILE_GIVEN_NAME,
  TABLE_PART_ID,
  THREAD_ID_PATTERN,
  TREE_ENTRY_PATTERN,
  VAULT_KEY,
} from "@notorious/protocol";

/**
 * An entry of the vault's tree: a project or a board, by its tree id.
 */
export const TREE_ENTRY = text({
  max: 32,
  pattern: TREE_ENTRY_PATTERN,
  description: "A project or board, by its id in the vault's tree",
});

/**
 * The name of a project or a board.
 */
const ENTRY_NAME = text({ max: 200, description: "The name, 1 to 200 characters" });

/**
 * Builds a vault command.
 */
function vault<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
): VaultCommand<Input> {
  return { kind: "vault", name, title, description, effect: "write", input };
}

/**
 * Every vault command.
 */
export const VAULT_COMMANDS: readonly VaultCommand[] = [
  VAULT_SEARCH,
  VAULT_CONTENT_READ,
  VAULT_CONTENT_ADD,
  ...RECIPE_COMMANDS,
  vault(
    "vault.project.create",
    "New project",
    "Makes a project, at the top of the vault or inside another project.",
    object({ name: ENTRY_NAME, parent: optional(TREE_ENTRY) }),
  ),
  vault(
    "vault.board.create",
    "New board",
    "Makes an empty board inside a project. `parent`, the project's id, is required: a board " +
      "with no parent project is refused, since every board belongs to a project.",
    object({ name: ENTRY_NAME, parent: TREE_ENTRY }),
  ),
  vault(
    "vault.entry.rename",
    "Rename",
    "Renames a project or a board.",
    object({ entry: TREE_ENTRY, name: ENTRY_NAME }),
  ),
  vault(
    "vault.entry.look",
    "Change icon",
    "Sets a project's or a board's icon (a kit icon name, or `ms:` and a Material Symbols " +
      "name) and its color (a tone name such as `blue`); null puts either back to the default.",
    object({
      entry: TREE_ENTRY,
      icon: nullable(
        text({
          max: MAX_ENTRY_ICON,
          pattern: ENTRY_ICON_PATTERN,
          description: "The icon's name, or null",
        }),
      ),
      tone: nullable(
        text({ max: 16, pattern: ENTRY_TONE_PATTERN, description: "The color's name, or null" }),
      ),
    }),
  ),
  vault(
    "vault.entry.star",
    "Star",
    "Stars a project or a board, so it sorts first among its siblings on Home, or takes the " +
      "star away with false.",
    object({ entry: TREE_ENTRY, starred: boolean("True to star it, false to take the star away") }),
  ),
  vault(
    "vault.entry.move",
    "Move to project",
    "Moves a project or a board into a project, after what is already there, or to the top of " +
      "the vault with a null parent. A project cannot move inside itself.",
    object({
      entry: TREE_ENTRY,
      parent: nullable(TREE_ENTRY),
    }),
  ),
  vault(
    "vault.entry.remove",
    "Delete",
    "Removes a project (with everything in it) or a board from the vault's list. Board files " +
      "stay in the vault, so history keeps them. Answers the tree and the id of the removal " +
      "this device kept (`removal`), which `vault_entry_restore` takes to put back exactly " +
      "this delete; null when it was too large to keep.",
    object({ entry: TREE_ENTRY }),
  ),
  vault(
    "vault.entry.restore",
    "Restore",
    "Puts a deleted project (with everything that was in it) or board back where it was, from " +
      "the removals this device kept. Its boards come back with their content.",
    object({
      removal: text({
        max: 36,
        pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        description: "The removal to undo, by its id",
      }),
    }),
  ),
  vault(
    "vault.thread.discard",
    "Discard a thread's work",
    "Takes back everything one thread changed, on every board it changed, as one change per " +
      "board by whoever asks, or two when it puts tags back on a block it brought back. Each " +
      "part another writer changed since stays as it is, and a block someone else took up " +
      "stays; the answer counts what went back and what stayed.",
    object({
      thread: text({ max: 64, pattern: THREAD_ID_PATTERN, description: "The thread, by its id" }),
    }),
  ),
  {
    ...vault(
      "vault.thread.accept",
      "Accept a thread's work",
      "Keeps everything one thread changed as it is, so its work is no longer offered to be " +
        "discarded. Nothing on the boards changes. A thread whose work was discarded cannot be " +
        "accepted, and an accepted thread cannot be discarded.",
      object({
        thread: text({ max: 64, pattern: THREAD_ID_PATTERN, description: "The thread, by its id" }),
      }),
    ),
    peopleOnly: "Accepting is for people: only a person can accept an agent's work, " +
      "its own or another agent's. An agent may discard its own thread.",
  },
  {
    ...vault(
      "vault.image.store",
      "Store a picture",
      "Stores a picture file in the vault once by its content (ADR-0117, ADR-0486) and answers its " +
        "`image`: the asset holding it (`<id>.<ext>`) and its width and height in pixels, " +
        "for board.image.add or board.block.add. `data` is the file's bytes in base64, at most " +
        "30 MB; PNG, JPEG, GIF, WebP, BMP and SVG are taken, told by their bytes, never their " +
        "name, and a picture of more than 32 megapixels is refused. Storing the same file again " +
        "stores nothing new. Nothing on any board changes.",
      object({ data: IMAGE_DATA }),
    ),
    anyScope: true,
  },
  {
    ...vault(
      "vault.file.store",
      "Store a file for a table row",
      "Stores a file in the vault once by its content (#1411) and answers its `file`, as " +
        "board.table.row.attach takes it: the asset holding it (`<id>.<ext>`), its name, its " +
        "size in bytes and, for a picture, its width and height in pixels. `data` is the file's " +
        "bytes in base64, at most 100 MB, and `name` the name it had. A row holds pictures " +
        "(PNG, JPEG, GIF, WebP, BMP and SVG, told by their bytes, at most 30 MB and 32 " +
        "megapixels), AVIF, PDF, MP4, WebM, MP3, WAV, CSV, text, JSON and BIN files; any other " +
        "kind, or bytes that are not the kind the name says, is refused by name and nothing is " +
        "stored. The name is kept without its folder or hidden characters. Storing the same " +
        "file again stores nothing new. Nothing on any board changes.",
      object({ data: ROW_FILE_DATA, name: ROW_FILE_GIVEN_NAME }),
    ),
    anyScope: true,
  },
  ...ASSET_COMMANDS,
];

/**
 * A folder path a person typed or picked.
 */
const FOLDER = text({ max: 4_096, description: "A folder on this computer" });

/**
 * The control characters, as a character class range, which no file name holds.
 */
const CONTROLS = `${String.fromCodePoint(0)}-${String.fromCodePoint(0x1f)}`;

/**
 * A JSON Canvas file's own name: a plain name with no folder in it and nothing Windows refuses,
 * ending in `.canvas`.
 */
export const CANVAS_FILE_NAME = new RegExp(
  `^[^<>:"/\\\\|?*${CONTROLS}]{0,192}[^<>:"/\\\\|?*${CONTROLS}. ]\\.canvas$`,
);

/**
 * A PNG export's own file name: a plain name with no folder in it and nothing Windows refuses,
 * ending in `.png` (#563).
 */
export const PNG_FILE_NAME = new RegExp(
  `^[^<>:"/\\\\|?*${CONTROLS}]{0,192}[^<>:"/\\\\|?*${CONTROLS}. ]\\.png$`,
);

/**
 * A JPEG export's own file name, held to the same rules, ending in `.jpg` (#1735).
 */
export const JPG_FILE_NAME = new RegExp(
  `^[^<>:"/\\\\|?*${CONTROLS}]{0,192}[^<>:"/\\\\|?*${CONTROLS}. ]\\.jpg$`,
);

/**
 * A PDF export's own file name, held to the same rules, ending in `.pdf` (#236).
 */
export const PDF_FILE_NAME = new RegExp(
  `^[^<>:"/\\\\|?*${CONTROLS}]{0,192}[^<>:"/\\\\|?*${CONTROLS}. ]\\.pdf$`,
);

/**
 * A Mermaid diagram's own file name, held to the same rules, ending in `.svg` for its drawing or
 * `.mmd` for its source (#1263).
 */
export const DIAGRAM_FILE_NAME = new RegExp(
  `^[^<>:"/\\\\|?*${CONTROLS}]{0,192}[^<>:"/\\\\|?*${CONTROLS}. ]\\.(?:svg|mmd)$`,
);

/**
 * The characters besides the controls no saved file's name holds: the deletion and C1 controls,
 * the zero-width characters and the direction controls that can disguise a name.
 */
const HIDDEN = "\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff";

/**
 * A table row's file saved outside the vault (#1411): a plain name with no folder in it, nothing
 * Windows refuses and no hidden character, ending in an extension. The core holds the extension
 * to the file's own kind and refuses a name Windows keeps for a device.
 */
export const SAVED_FILE_NAME = new RegExp(
  `^[^<>:"/\\\\|?*${CONTROLS}${HIDDEN}]{0,192}[^<>:"/\\\\|?*${CONTROLS}${HIDDEN}. ]\\.[A-Za-z0-9]{1,16}$`,
);

/**
 * The settings `app.preference.set` changes, the Core API's own list (its `PREFERENCE_CHOICES`
 * has their choices).
 */
export { PREFERENCE_NAMES };

/**
 * Every app command, declared with literal names.
 */
const APP_COMMAND_TABLE = [
  {
    kind: "app",
    name: "app.vault.create",
    title: "New vault",
    description: "Makes a vault called `name` as a new folder inside `location`, and opens it. " +
      "With `encrypted`, its key is made and kept in Windows Credential Manager before the first " +
      "file is written and every file but the vault file is sealed (#1484, ADR-0340); if the key " +
      "cannot be kept, no vault is made. It chooses a secret, so it is the person's alone.",
    effect: "write",
    input: object({
      name: text({ max: 100 }),
      location: FOLDER,
      encrypted: optional(boolean("Whether the vault's files are sealed with a key kept here")),
    }),
  },
  {
    kind: "app",
    name: "app.board.export",
    title: "Export board",
    description: "Writes a board into a folder outside the vault in an open format: JSON Canvas " +
      "(one .canvas file), Markdown (a file per note and sticky), CSV (a table per kind of " +
      "block) or PNG or JPG (one picture of the whole board, or of `blocks` when given, what their " +
      "frames hold included, painted by the window showing the board: with none it is refused " +
      "no_board) or PDF (a page for each frame, in the order of frames: each of `blocks` that " +
      "is a frame, the rest of them on one page, or every frame on the board when none are " +
      "given; painted the same way), or for Mermaid diagrams SVG (each diagram among `blocks`, " +
      "or every one on the board, drawn as an .svg file by the window showing the board) or MMD " +
      "(each one's source as a .mmd file, which needs no window); a board with none of them is " +
      "refused missing; or BOARDSVG, the board's own SVG picture drawn by the same window. " +
      "With `area` a picture, a PDF page or an SVG shows only that part of the board; with " +
      "`width` a PNG or JPG is that many pixels wide in place of `scale` (never both); a JPG " +
      "has no transparency, so a transparent background is refused invalid. Nothing there is " +
      "replaced.",
    effect: "write",
    input: object({
      board: text({
        max: 64,
        pattern: /^[A-Za-z0-9_-]{1,64}$/,
        description: "The board, by its document id",
      }),
      format: oneOf(BOARD_EXPORT_FORMATS, "The format to write"),
      folder: FOLDER,
      fileName: optional(text({
        max: 200,
        pattern: new RegExp(
          `${CANVAS_FILE_NAME.source}|${PNG_FILE_NAME.source}|${JPG_FILE_NAME.source}|` +
            `${PDF_FILE_NAME.source}|${DIAGRAM_FILE_NAME.source}`,
        ),
        description: "For JSON Canvas the file's own name ending in .canvas, for PNG ending in " +
          ".png, for JPG ending in .jpg, for PDF ending in .pdf, for the board's SVG or one " +
          "diagram's SVG or MMD ending in .svg or .mmd " +
          "(from the Save dialog); the board's name, or each diagram's type, when left out",
      })),
      blocks: optional(list(FIELDS.block, {
        min: 1,
        max: MAX_LOCK_BLOCKS,
        unique: true,
        description: "For PNG or PDF, the blocks to paint (the selection), for SVG or MMD the " +
          "Mermaid diagrams to write, for Markdown or CSV the blocks to write, what their frames " +
          "hold included, refused not found when one is not on the board; the whole board when " +
          "left out",
      })),
      scale: optional(number({
        min: IMAGE_SCALES.min,
        max: IMAGE_SCALES.max,
        whole: true,
        description: "For PNG, JPG or PDF, pixels a board unit: 1, 2 (the default), 3 or 4",
      })),
      width: IMAGE_WIDTH,
      area: EXPORT_AREA,
      theme: IMAGE_THEME,
      background: IMAGE_BACKGROUND,
      comments: optional(boolean(
        "For PNG, whether the comment pins are painted on the picture; none when left out (#208)",
      )),
      keepColors: optional(boolean(
        "For Markdown, whether text colors are kept as HTML spans and highlights as <mark> with " +
          "their color; left out, colors are dropped and a highlight is a bare <mark> (#1743)",
      )),
    }),
  },
  {
    kind: "app",
    name: "app.table.file.save",
    title: "Save a row's file",
    description: "Writes one of a table row's files (#1411) from the vault into a folder outside " +
      "it, the folder the person chose in the save dialog, as `fileName`: a plain name ending " +
      "in the file's own extension (`.jpeg` for a JPEG too), never a name Windows keeps for a " +
      "device. Nothing there is replaced: a name taken already is written as the next free one " +
      '("Report (2).pdf"), and the answer names the file written. Refused missing for a ' +
      "board, table, row or file that is not there, and when the file has not reached this " +
      "vault yet (a collaborator's, still syncing).",
    effect: "write",
    input: object({
      board: text({
        max: 64,
        pattern: /^[A-Za-z0-9_-]{1,64}$/,
        description: "The board, by its document id",
      }),
      table: FIELDS.block,
      row: TABLE_PART_ID,
      asset: text({
        max: 69,
        pattern: ROW_FILE_ASSET_PATTERN,
        description: "The file's asset (`<id>.<ext>`), as the row names it",
      }),
      folder: FOLDER,
      fileName: text({
        max: 200,
        pattern: SAVED_FILE_NAME,
        description: "The file's own name, ending in its extension (from the Save dialog)",
      }),
    }),
  },
  {
    kind: "app",
    name: "app.image.file.save",
    title: "Save an image's picture",
    description: "Writes the original file of an image's picture (#1896) from the vault into a " +
      "folder outside it, the folder the person chose in the save dialog, as `fileName`: a plain " +
      "name ending in the picture's own extension (`.jpeg` for a JPEG too), never a name Windows " +
      "keeps for a device. The bytes are the file as it came in, never a crop or a copy. Nothing " +
      'there is replaced: a name taken already is written as the next free one ("Plan (2).png"), ' +
      "and the answer names the file written. Refused missing for a board or an image that is " +
      "not there, and when the picture has not reached this vault yet (a collaborator's, still " +
      "syncing).",
    effect: "write",
    input: object({
      board: text({
        max: 64,
        pattern: /^[A-Za-z0-9_-]{1,64}$/,
        description: "The board, by its document id",
      }),
      block: FIELDS.block,
      folder: FOLDER,
      fileName: text({
        max: 200,
        pattern: SAVED_FILE_NAME,
        description: "The picture's own name, ending in its extension (from the Save dialog)",
      }),
    }),
  },
  {
    kind: "app",
    name: "app.project.export",
    title: "Export project",
    description: "Writes every board of a project, and of the projects inside it, into a new " +
      "folder named after it, outside the vault: a .canvas file per board (JSON Canvas) or a " +
      "folder of notes per board (Markdown) or of tables per board (CSV). Nothing there is " +
      "replaced.",
    effect: "write",
    input: object({
      project: TREE_ENTRY,
      format: oneOf(["canvas", "markdown", "csv"] as const, "The format to write"),
      folder: FOLDER,
    }),
  },
  {
    kind: "app",
    name: "app.vault.export",
    title: "Export vault",
    description: "Writes every board of the open vault, each in its project's folder, into a " +
      "new folder named after the vault, outside it, in JSON Canvas, Markdown or CSV.",
    effect: "write",
    input: object({
      format: oneOf(["canvas", "markdown", "csv"] as const, "The format to write"),
      folder: FOLDER,
    }),
  },
  {
    kind: "app",
    name: "app.export.cancel",
    title: "Cancel the export",
    description: "Stops the picture, PDF or SVG export a person started in the Export dialog, " +
      "while it is being painted (#1735): the window stops painting and nothing is written to " +
      "the folder. A file already being written is finished whole, never cut. Answers " +
      "`stopped`: 1 when an export was stopped, 0 when none was running or it was already writing.",
    effect: "write",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.folder.show",
    title: "Show in File Explorer",
    description: "Opens File Explorer with a file or folder selected: the open vault or " +
      "something in it, a recent vault's folder, or what an export wrote.",
    effect: "read",
    input: object({
      path: text({ max: 32_767, description: "A file or folder on this computer" }),
    }),
  },
  {
    kind: "app",
    name: "app.link.open",
    title: "Open link",
    description: "Opens a web page (https or http) or an email address (mailto) in the default " +
      "browser or mail program (#226). Any other address, a block link included, is refused; the " +
      "page asks the person once per site before it asks this.",
    effect: "read",
    input: object({ href: text({ max: 2_048, description: "A web or email address" }) }),
  },
  {
    kind: "app",
    name: "app.board.reopen",
    title: "Reopen board",
    description: "Opens again a board that was stopped after it kept failing, " +
      "with its failures forgotten.",
    effect: "write",
    input: object({ board: text({ max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/ }) }),
  },
  {
    kind: "app",
    name: "app.whatsnew.seen",
    title: "Got it",
    description: "Marks this version's release notes as shown, so What's new does not open by " +
      "itself again.",
    effect: "write",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.notices.read",
    title: "Open source licenses",
    description: "Answers the license and the third-party notices the build carries (#1201).",
    effect: "read",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.update.install",
    title: "Get the update",
    description: "Opens the newer release's page in the browser, to download it.",
    effect: "write",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.crash.seen",
    title: "Dismiss the crash notice",
    description: "Marks the notice that the last session ended unexpectedly as seen, so it " +
      "does not show again, a reloaded page included, until a session ends that way again. " +
      "Every crash in the local crash log so far is marked seen with it.",
    effect: "write",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.crash.read",
    title: "Read the crash log",
    description: "Reads the local crash log for Details: the newest crashes since the last " +
      "seen, at most 10, each with what stopped, how often it has happened, what Notorious " +
      "did and the technical details, with home folders written as ~. Nothing is sent anywhere.",
    effect: "read",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.crash.clear",
    title: "Clear crash reports",
    description: "Removes every crash report kept on this computer (Settings, About), and " +
      "answers the empty crash log.",
    effect: "write",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.update.retry",
    title: "Try the update again",
    description: "Checks for a newer release again.",
    effect: "write",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.vault.save",
    title: "Try saving again",
    description: "Tries every save that failed (a full disk, a drive that went away) again now. " +
      "Changes that could not be saved are kept until they can.",
    effect: "write",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.vault.forget",
    title: "Remove from list",
    description: "Takes a vault off the list of recent vaults. Its folder and everything in it " +
      "stay as they are.",
    effect: "write",
    input: object({
      vault: text({
        max: 26,
        pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/,
        description: "The vault, by its id",
      }),
    }),
  },
  {
    kind: "app",
    name: "app.preference.set",
    title: "Change a setting",
    description: "Changes one of this device's settings: `launch` (`last` or `launcher`), " +
      "`theme` (`system`, `light` or `dark`), `close` (`tray` or " +
      "`quit`), `singleKeys` (`on` or `off`: whether keys without Ctrl or Alt run board " +
      "shortcuts), `exchangeRates` (`off` or `on`: whether the app fetches the day's " +
      "exchange rates so Solve notes can convert money), `minimap` (`shown` or `hidden`), " +
      "`navigation` (`auto`, `mouse` or `trackpad`: how the wheel moves the board), " +
      "`wheel` (`pans` or `zooms`: what a mouse wheel does, `app.view.wheel` sets it too), " +
      "`cursors` (`shown` or `hidden`: collaborators' cursors) or `alignment` (`on` or " +
      "`off`: whether moved blocks line up with the others), `bringing` (`follow` or `ignore`: " +
      "whether someone bringing you to their view moves yours), `grid` (`dots`, `lines` or `none`) " +
      "or `spelling` (`on` or `off`: Check spelling, whether misspelled words are underlined in " +
      "the text being edited) or `linkPreviews` (`off` or `on`: whether the app fetches the " +
      "title and thumbnail of a YouTube, Vimeo or Loom link from the provider; off, it never " +
      "reaches those sites for them), `updates` (`on` or `off`: whether the app asks GitHub " +
      "daily for a newer version), `contrast` (`off` or `on`: More contrast, stronger borders, " +
      "secondary text and focus rings in both themes; off follows the system's own setting) or " +
      "`precise` (`off` or `on`: Precise selection, a marquee takes a block only when at least 90 " +
      "percent of it is inside) or `language` (`auto` to follow the system, or a language code the app " +
      "ships: the language of the app's words, dates and numbers; exports never follow it). " +
      "It applies at once.",
    effect: "write",
    input: object({
      name: oneOf(PREFERENCE_NAMES, "The setting"),
      value: text({
        max: 20,
        pattern: /^[A-Za-z-]+$/,
        description: "One of the setting's choices",
      }),
    }),
  },
  {
    kind: "app",
    name: "app.embed.preview",
    title: "Read a video link's preview",
    description: "The title and thumbnail of the YouTube, Vimeo or Loom video `href` plays as " +
      "(#182): the core fetches them from the provider's public oEmbed address in a worker " +
      "fenced to the provider's hosts, only while Link previews is on, keeps them on this " +
      "device, and answers the title as plain text and the thumbnail as checked bytes, never " +
      "as an address. Null when previews are off, the address is not a listed video, or " +
      "nothing could be fetched or kept. The window's own cache: not for agents.",
    effect: "read",
    input: object({
      href: text({ max: MAX_HREF, description: "The address of the video link card" }),
    }),
  },
  {
    kind: "app",
    name: "app.link.preview",
    title: "Read a link's preview",
    description: "The title, description, site and picture of the web page `href` (ADR-0433), " +
      "kept on this device once fetched and reused on every later view, offline included. " +
      "`cached` reads only what is kept and never fetches (a link someone else or an agent " +
      "added); `auto` fetches once when nothing is kept or it is a week old (a link this person " +
      "added); `refresh` fetches again because the person asked. Null while Link previews is " +
      "off. The window's own cache: not for agents.",
    effect: "read",
    input: object({
      href: text({ max: MAX_HREF, description: "The address of the link card" }),
      mode: oneOf(["cached", "auto", "refresh"], "How the preview may be read"),
    }),
  },
  {
    kind: "app",
    name: "app.link.preview.clear",
    title: "Clear link previews",
    description: "Lets go of every web page preview this device keeps (ADR-0433), for Settings, " +
      "Storage; each is fetched again only as `app.link.preview` allows. Answers how many went.",
    effect: "write",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.palette.color.add",
    title: "Add to My colors",
    description: "Puts a custom color first in My colors, the person's own colors that every " +
      "style popover shows after the palette on every board: once, newest first, 50 at most, " +
      "the oldest dropped. It is kept in the app data folder on this computer.",
    effect: "write",
    input: object({ color: MY_COLOR }),
  },
  {
    kind: "app",
    name: "app.palette.color.remove",
    title: "Remove from My colors",
    description: "Takes a custom color out of My colors. Blocks that use it keep it.",
    effect: "write",
    input: object({ color: MY_COLOR }),
  },
  {
    kind: "app",
    name: "app.pen.preset.select",
    title: "Choose a pen preset",
    description: "Picks one of the pen's or the highlighter's three presets (a color and a " +
      "thickness) as the one the next line is drawn with; each tool keeps its own choice. " +
      "Kept in the app data folder on this computer, not in a vault.",
    effect: "write",
    input: object({ tool: PEN_PRESET_TOOL, slot: PEN_PRESET_SLOT }),
  },
  {
    kind: "app",
    name: "app.pen.preset.set",
    title: "Edit a pen preset",
    description: "Replaces one of the pen's or the highlighter's three presets with a color " +
      "(auto, a board palette color's name or #rrggbb) and a thickness (1 to 24 board units), " +
      "and chooses it. Refused for a color that is none of these. Kept in the app data " +
      "folder on this computer, not in a vault.",
    effect: "write",
    input: object({
      tool: PEN_PRESET_TOOL,
      slot: PEN_PRESET_SLOT,
      color: PEN_PRESET_COLOR,
      width: PEN_PRESET_WIDTH,
    }),
  },
  {
    kind: "app",
    name: "app.pen.pressure.set",
    title: "Turn pen pressure on or off",
    description: "Sets whether the pen reads how hard a stylus is pressed. Off, the pressure " +
      "is ignored and a line is drawn as a mouse's is. Kept in the app data folder on this " +
      "computer.",
    effect: "write",
    input: object({ on: boolean("True for pressure on, false for off") }),
  },
  {
    kind: "app",
    name: "app.board.shown",
    title: "Remember the board on screen",
    description: "Remembers which board of the open vault the window shows, or none for Home, " +
      "so the next start reopens the vault on it. The window's own state: not for agents.",
    effect: "write",
    input: object({
      board: nullable(text({
        max: 26,
        pattern: BOARD_ID_PATTERN,
        description: "The board's document id, or null for Home",
      })),
    }),
  },
  {
    kind: "app",
    name: "app.board.camera.save",
    title: "Remember where the board is viewed",
    description: "Keeps the camera a board of the open vault is shown at on this device, so " +
      "the board reopens there. The window's own state: never in the vault, not for agents.",
    effect: "write",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
      camera: BOARD_CAMERA,
    }),
  },
  {
    kind: "app",
    name: "app.board.camera.read",
    title: "Read where the board was viewed",
    description: "The camera this device last showed a board of the open vault at, or null.",
    effect: "read",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
    }),
  },
  {
    kind: "app",
    name: "app.device.keep",
    title: "Remember a device choice",
    description: "Keeps one of this device's own choices in the app data folder. The window's " +
      "own state: not for agents.",
    effect: "write",
    input: object({
      key: DEVICE_STATE_KEY,
      board: optional(text({ max: 26, pattern: BOARD_ID_PATTERN })),
      value: text({ max: MAX_DEVICE_TEXT }),
    }),
  },
  {
    kind: "app",
    name: "app.device.read",
    title: "Read the device choices",
    description: "This device's own kept choices, by name. The window's own state: not for " +
      "agents.",
    effect: "read",
    input: object({ board: optional(text({ max: 26, pattern: BOARD_ID_PATTERN })) }),
  },
  {
    kind: "app",
    name: "app.board.preview.save",
    title: "Keep a board's preview picture",
    description: "Keeps a small picture of a whole board of the open vault on this device, so " +
      "the board opens showing it before its blocks are drawn (#160). `seq` is the board's " +
      "change counter when the picture was painted; a picture older than the one kept is not " +
      "kept. The core checks the bytes are the PNG the fields say, within 1,024 pixels and " +
      "512 KB, and keeps the pictures of all boards within a total limit, letting the oldest " +
      "go. The window's own cache: never in the vault, rebuilt by opening the board, not for " +
      "agents.",
    effect: "write",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
      ...BOARD_PREVIEW_FIELDS,
    }),
  },
  {
    kind: "app",
    name: "app.board.preview.read",
    title: "Read a board's preview picture",
    description: "The preview picture this device kept for a board of the open vault in the " +
      "`look` asked for (light or dark), or null when it has none or what it kept fails its " +
      "checks (a damaged, oversized, foreign or wrong-looking file reads as none).",
    effect: "read",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
      look: PREVIEW_LOOK,
    }),
  },
  {
    kind: "app",
    name: "app.board.preview.paint",
    title: "Paint a board's preview in the background",
    description: "Asks the core to look at a board of the open vault before the others when it " +
      "paints previews of boards nobody has opened or whose picture is out of date (#160): it " +
      "does so only when the app is idle, one board at a time, and only for the vault the first " +
      "window shows. Answers whether the board was taken. The window's own cache: never in the " +
      "vault, not for agents.",
    effect: "write",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
    }),
  },
  {
    kind: "app",
    name: "app.board.style.remember",
    title: "Remember the last style",
    description: "Keeps the style a person last used for one kind on a board of the open vault, " +
      "which the next block of that kind they add, or line they draw (kind `connector`), takes " +
      "(#200). It replaces the kind's last style whole; an empty style forgets it. The device's " +
      "own state, kept in the app data folder: never in the vault, not for agents.",
    effect: "write",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
      kind: LAST_STYLE_KIND,
      style: LAST_STYLE,
    }),
  },
  {
    kind: "app",
    name: "app.board.style.forget",
    title: "Reset the default style",
    description: "Forgets the style a person last used for one kind on a board of the open " +
      "vault, so the next block of that kind takes the kind's own style again (#200).",
    effect: "write",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
      kind: LAST_STYLE_KIND,
    }),
  },
  {
    kind: "app",
    name: "app.board.style.read",
    title: "Read the last styles",
    description: "The style a person last used for each kind on a board of the open vault, on " +
      "this device; none for a board the vault does not hold.",
    effect: "read",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
    }),
  },
  {
    kind: "app",
    name: "app.vault.retention",
    title: "Keep history",
    description: "Sets how long the open vault keeps every single change: `7d`, `30d` or `90d` " +
      "(days), or `forever`. History older than that is thinned to checkpoints, never thrown " +
      "away. The setting is the vault's, so every device reads the same one. It is the " +
      "person's alone: an agent cannot shorten the record of its own work.",
    effect: "write",
    input: object({ retention: oneOf(RETENTION_CHOICES, "How long every change is kept") }),
  },
  // `app.vault.encrypt` is the encryption plugin's (`@notorious/plugin-encryption`, ADR-0398);
  // showing the key and unlocking stay here, so an encrypted vault opens with no plugin package.
  {
    kind: "app",
    name: "app.vault.key.show",
    title: "Show the vault's key",
    description: "Answers the open encrypted vault's key, for the person to copy to another " +
      "device that opens the same vault. It is the one secret ever sent back, to the person's " +
      "own window alone: it is not an MCP tool and no agent is offered it.",
    effect: "read",
    input: object({}),
  },
  {
    kind: "app",
    name: "app.vault.unlock",
    title: "Unlock a vault with its key",
    description: "Gives a locked encrypted vault from the recent list the key copied from a " +
      "device that opens it, and opens it. The key is tried before it is kept: a key that is " +
      "not the vault's is refused by name and nothing is kept or changed. The key is a secret, " +
      "so this is the person's alone and is not an MCP tool.",
    effect: "write",
    input: object({
      vault: text({
        max: 26,
        pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/,
        description: "The locked vault, by its id from the recent list",
      }),
      key: VAULT_KEY,
    }),
  },
  {
    kind: "app",
    name: "app.vault.open_in_window",
    title: "Open vault in new window",
    description: "Shows a vault from the recent list in a window of its own, or brings forward " +
      "the window that already holds it (#246). One vault shows in one window, and at most " +
      "sixteen windows are open. It changes the person's screen, so it is theirs alone and is " +
      "not offered to agents.",
    effect: "write",
    input: object({
      vault: text({
        max: 26,
        pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/,
        description: "The vault to show, by its id from the recent list",
      }),
    }),
  },
  {
    kind: "app",
    name: "app.vault.open",
    title: "Open vault",
    description: "Opens the vault in a folder. With `expect`, refuses a folder holding any other " +
      "vault, as Locate does for a vault that moved.",
    effect: "write",
    input: object({
      path: FOLDER,
      expect: optional(
        text({
          max: 26,
          pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/,
          description: "The vault the folder should hold, by its id",
        }),
      ),
    }),
  },
  {
    kind: "app",
    name: "app.recipe.run",
    title: "Run a recipe",
    description:
      "Runs one of the vault's recipes (ADR-0511) as the person's own: its script runs " +
      "under the scope of the person at this window, every board of the vault, never the scope of " +
      "whoever saved it, as one change and one undo step, as `notorious_run` runs a script. " +
      "Answers `output`, what the script printed. An agent runs a recipe with `notorious_run` " +
      "and its `recipe`, under its own scope.",
    effect: "write",
    input: object({ recipe: RECIPE_ID }),
  },
] as const satisfies readonly AppCommand[];

/**
 * Every app command.
 */
export const APP_COMMANDS: readonly AppCommand[] = APP_COMMAND_TABLE;

/**
 * The name of an app command, as a literal union.
 */
export type AppCommandName = (typeof APP_COMMAND_TABLE)[number]["name"];
