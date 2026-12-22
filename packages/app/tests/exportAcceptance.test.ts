/**
 * @module
 * Section 4.20.2's acceptance of the Export dialog, read check by check (#3446): every option the
 * dialog lists exports for a person (`app.board.export`, `app.vault.export`) and for an agent (the
 * `board.export.*` tools or the same app command, each a tool), no word of the dialog names a plan,
 * and an area off the board's range, a scale of 0 and a width over the limit are refused by the
 * command's schema with a plain reason. The pull request lists the test or story for each check.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  APP_COMMANDS,
  EXPORT_IMAGE_INPUT,
  EXPORT_PDF_INPUT,
  EXPORT_SVG_INPUT,
  toolName,
} from "@notorious/commands";
import { EXPORT_FORMATS } from "@notorious/protocol";
import {
  commandFormat,
  type DiagramType,
  EXPORT_KINDS,
  type ExportKind,
  type PictureType,
} from "../src/exportOptions.ts";
import { EXPORT_DIALOG_MESSAGES } from "../src/messages/lazy/exportDialog.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const FOLDER = "D:\\Exports";

/**
 * One option the dialog offers, the command the person's Export runs and the one an agent calls.
 */
interface Option {
  readonly kind: ExportKind;
  readonly picture: PictureType;
  readonly diagram: DiagramType;
  /**
   * The agent's command for the same file.
   */
  readonly agent: string;
}

const OPTIONS: readonly Option[] = [
  { kind: "picture", picture: "png", diagram: "svg", agent: "board.export.image" },
  { kind: "picture", picture: "jpg", diagram: "svg", agent: "board.export.image" },
  { kind: "picture", picture: "svg", diagram: "svg", agent: "board.export.svg" },
  { kind: "pdf", picture: "png", diagram: "svg", agent: "board.export.pdf" },
  { kind: "markdown", picture: "png", diagram: "svg", agent: "app.board.export" },
  { kind: "csv", picture: "png", diagram: "svg", agent: "app.board.export" },
  { kind: "canvas", picture: "png", diagram: "svg", agent: "app.board.export" },
  { kind: "diagrams", picture: "png", diagram: "svg", agent: "app.board.export" },
  { kind: "diagrams", picture: "png", diagram: "mmd", agent: "app.board.export" },
  { kind: "vault", picture: "png", diagram: "svg", agent: "app.vault.export" },
];

/**
 * The input schema of the app command `name`.
 */
function appInput(name: string) {
  const command = APP_COMMANDS.find((known) => known.name === name);
  assert(command !== undefined, name);
  return command.input;
}

Deno.test("every option the dialog lists is in the table, so a new one cannot arrive without both routes", () => {
  const listed = new Set(EXPORT_KINDS.map((entry) => entry.kind));
  const covered = new Set(OPTIONS.map((option) => option.kind));
  assertEquals([...listed].sort(), [...covered].sort());
  // The three picture file types are each an option of Picture.
  assertEquals(
    OPTIONS.filter((option) => option.kind === "picture").map((option) => option.picture),
    ["png", "jpg", "svg"],
  );
});

Deno.test("every option exports for a person: the format it chooses is one app.board.export or app.vault.export reads", () => {
  const board = appInput("app.board.export");
  const vault = appInput("app.vault.export");
  // The formats a backup writes are the protocol's, and the command reads exactly those.
  assert(EXPORT_FORMATS.length > 0);
  assertFalse(check(vault, { format: "pdf", folder: FOLDER }).ok);
  for (const option of OPTIONS) {
    const format = commandFormat(option.kind, option.picture, option.diagram);
    const label = `${option.kind} ${option.picture} ${option.diagram}`;
    if (format === null) {
      // The vault backup is its own command, in each of the open text formats.
      for (const each of EXPORT_FORMATS) {
        assert(check(vault, { format: each, folder: FOLDER }).ok, `${label} ${each}`);
      }
      continue;
    }
    assert(check(board, { board: BOARD, format, folder: FOLDER }).ok, label);
  }
});

/**
 * What the agent calls for a dialog choice: the command, and the input the choice becomes.
 */
function agentCall(option: Option): { command: string; input: Record<string, unknown> } {
  const format = commandFormat(option.kind, option.picture, option.diagram);
  if (format === "png" || format === "jpg") {
    return { command: "board.export.image", input: { type: format, scale: 2 } };
  }
  if (format === "boardsvg") return { command: "board.export.svg", input: {} };
  if (format === "pdf") return { command: "board.export.pdf", input: { scale: 2 } };
  if (format === null) return { command: "app.vault.export", input: { format: "csv" } };
  return { command: "app.board.export", input: { format } };
}

Deno.test("every option exports for an agent: the dialog's choice becomes the input of the command an agent calls", () => {
  const schemas: Record<string, Parameters<typeof check>[0]> = {
    "board.export.image": EXPORT_IMAGE_INPUT,
    "board.export.svg": EXPORT_SVG_INPUT,
    "board.export.pdf": EXPORT_PDF_INPUT,
  };
  for (const option of OPTIONS) {
    const call = agentCall(option);
    assertEquals(call.command, option.agent, `${option.kind} ${option.picture}`);
    // The tool an agent calls is the command's name with underscores. The board.export commands
    // belong to the export plugin, which the app may not import, so their registry names and tools
    // are held in packages/plugin-export-extras/tests/exportCommands.test.ts; here each one's input
    // schema, the constant the registry reads, is what the dialog's choice must satisfy.
    assertEquals(toolName(call.command), call.command.replaceAll(".", "_"));
    if (call.command.startsWith("app.")) appInput(call.command);
    const schema = schemas[call.command] ?? appInput(call.command);
    // A board id is the app command's own field; the tools take the board they run on.
    const input = call.command.startsWith("app.")
      ? {
        ...call.input,
        ...(call.command === "app.board.export" ? { board: BOARD } : {}),
        folder: FOLDER,
      }
      : call.input;
    assert(check(schema, input).ok, `${call.command} reads ${JSON.stringify(input)}`);
  }
  // The dialog's picture types arrive as the agent's types: JPG is type jpg, SVG is its own tool.
  const calls = OPTIONS.map(agentCall);
  assertEquals(calls[0]?.input["type"], "png");
  assertEquals(calls[1]?.input["type"], "jpg");
  assertEquals(calls[2]?.command, "board.export.svg");
  assertFalse(check(EXPORT_IMAGE_INPUT, { type: "svg" }).ok, "an SVG is not an image type");
});

Deno.test("no word of the dialog or of Draw an area names a plan, a price or an upgrade", () => {
  const plan =
    /\b(plans?|paid|pay|upgrade[sd]?|pro|business|premium|enterprise|subscri\w*|trial|price|free tier|licen[sc]e[sd]?)\b/i;
  const words = Object.entries(EXPORT_DIALOG_MESSAGES);
  assert(words.length > 60, "the whole catalog of the dialog is read");
  for (const [id, text] of words) assertFalse(plan.test(text), `${id}: ${text}`);
  // The area's own words are in the same catalog.
  assertStringIncludes(EXPORT_DIALOG_MESSAGES["exportDialog.area.draw"], "Draw an area");
});

Deno.test("an area off the board's range, a scale of 0 and a width over the limit are refused, each with a plain reason", () => {
  const reasons: readonly { input: unknown; path: string; says: string }[] = [
    { input: { scale: 0 }, path: "value.scale", says: "must be from 1 to 4" },
    { input: { width: 8_193 }, path: "value.width", says: "must be from 1 to 8192" },
    { input: { width: 0 }, path: "value.width", says: "must be from 1 to 8192" },
    {
      input: { area: { x: 1e9 + 1, y: 0, w: 10, h: 10 } },
      path: "value.area.x",
      says: "must be from -1000000000 to 1000000000",
    },
    {
      input: { area: { x: 0, y: 0, w: 0, h: 10 } },
      path: "value.area.w",
      says: "must be from 1 to 1000000",
    },
    {
      input: { area: { x: 0, y: 0, w: 10, h: 1e6 + 1 } },
      path: "value.area.h",
      says: "must be from 1 to 1000000",
    },
  ];
  for (const { input, path, says } of reasons) {
    const read = check(EXPORT_IMAGE_INPUT, input);
    assert(!read.ok, JSON.stringify(input));
    assertEquals(read.problem.path, path);
    assertEquals(read.problem.message, says);
    // A reason is a sentence, never a stack, a type name or the schema's internals.
    assertFalse(/\bat \w+\.ts|TypeError|undefined|\[object/.test(read.problem.message));
  }
  // The same refusals hold on the command the dialog runs for a person, and on the PDF and SVG.
  const board = appInput("app.board.export");
  const base = { board: BOARD, format: "png", folder: FOLDER };
  assertFalse(check(board, { ...base, scale: 0 }).ok);
  assertFalse(check(board, { ...base, width: 8_193 }).ok);
  assertFalse(check(board, { ...base, area: { x: 0, y: 0, w: 0, h: 5 } }).ok);
  assertFalse(check(EXPORT_PDF_INPUT, { scale: 0 }).ok);
  assertFalse(check(EXPORT_SVG_INPUT, { area: { x: Number.NaN, y: 0, w: 1, h: 1 } }).ok);
});

Deno.test("hostile: a prototype word as an option, a format or a file type is refused and no tool runs", () => {
  const board = appInput("app.board.export");
  for (const word of PROTOTYPE_WORDS) {
    assertFalse(check(board, { board: BOARD, format: word, folder: FOLDER }).ok, word);
    assertFalse(check(EXPORT_IMAGE_INPUT, { type: word }).ok, word);
    assertFalse(check(appInput("app.vault.export"), { format: word, folder: FOLDER }).ok, word);
  }
});
