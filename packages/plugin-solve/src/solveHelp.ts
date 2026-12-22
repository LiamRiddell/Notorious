/**
 * @module
 * Solve's help guide: one quiet Help control on a selected note's toolbar and the command behind
 * it, `solve.help.open`, which opens the Solve documentation site in the person's browser through
 * the page's own way of opening a web address (`app.link.open` in the core, asked about once per
 * site). The page never navigates and no permission is added. This file is data only, read by the
 * core and the page alike, so it imports nothing but the command interface; the handler that
 * opens the address is the page's (`solvePage.ts`).
 *
 * The site's address is one named constant, `SOLVE_DOCUMENTATION_URL`, which the owner supplies.
 * Until it holds an https address the command is not registered at all, so the toolbar control,
 * the palette row and the handler are absent rather than linking to nothing. The command is a
 * view command, the person's own, so it is not an MCP tool (ADR-0051): an agent reads the address
 * in the Solve documentation instead.
 *
 * ```mermaid
 * flowchart LR
 *   URL["SOLVE_DOCUMENTATION_URL"] --> CHECK{"https, no sign-in, no spaces?"}
 *   CHECK -->|"no"| NONE["No command, no control"]
 *   CHECK -->|"yes"| COMMAND["solve.help.open"]
 *   COMMAND -->|"run"| OPEN["port.openAddress: app.link.open"]
 * ```
 */
import { type CommandPlugin, object, type ViewCommand } from "@notorious/commands";

/**
 * The address of the Solve documentation site, which the owner supplies (the open question in
 * `docs/open-questions.md`). OWNER SUPPLIED VALUE: null until the site is published. While it is
 * null, or anything but an https address, the Help control and its command are not offered.
 */
export const SOLVE_DOCUMENTATION_URL: string | null = null;

/**
 * The name of the command that opens the Solve documentation.
 */
export const SOLVE_HELP_COMMAND = "solve.help.open";

/**
 * The longest address taken, the same limit `app.link.open` reads.
 */
export const MAX_DOCUMENTATION_URL = 2_048;

/**
 * Whether `code` is a character no address the help opens may hold: a control character (below a
 * space, delete, or the C1 range), a space, a no-break space, a zero-width mark, a line or
 * paragraph separator, or the byte order mark.
 */
function isUnsafeCode(code: number): boolean {
  return code <= 0x20 || (code >= 0x7f && code <= 0xa0) || (code >= 0x2000 && code <= 0x200f) ||
    code === 0x2028 || code === 0x2029 || code === 0x3000 || code === 0xfeff;
}

/**
 * Whether `value` holds a character `isUnsafeCode` refuses.
 */
function hasUnsafeCharacter(value: string): boolean {
  for (let at = 0; at < value.length; at++) {
    if (isUnsafeCode(value.charCodeAt(at))) return true;
  }
  return false;
}

/**
 * The address the help opens for `value`, or null when it is no safe https address: anything but a
 * string, an empty or oversized one, one with whitespace or control characters, one that does not
 * parse, any scheme but https (http, javascript, data, file, a block link), and one that carries a
 * user name or password. The address answered is the parsed one, so a look-alike spelling of the
 * host is answered in the form the browser opens.
 */
export function documentationAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > MAX_DOCUMENTATION_URL) return null;
  if (hasUnsafeCharacter(value)) return null;
  if (!URL.canParse(value)) return null;
  const parsed = new URL(value);
  if (parsed.protocol !== "https:" || parsed.hostname.length === 0) return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  return parsed.href;
}

/**
 * `solve.help.open`: opens the Solve documentation in the person's browser.
 */
export const SOLVE_HELP_VIEW: ViewCommand = Object.freeze({
  kind: "view",
  name: SOLVE_HELP_COMMAND,
  title: "Solve help",
  description: "Opens the Solve documentation site in the person's default browser, asking " +
    "first the one time a site has not been opened before. The page itself never navigates.",
  effect: "read",
  input: object({}),
});

/**
 * The help's commands for a supplied `value`: `solve.help.open` for a safe https address
 * (`documentationAddress`), and none otherwise, so nothing is offered that would link to nothing.
 */
export function solveHelpCommands(value: unknown): readonly ViewCommand[] {
  return documentationAddress(value) === null
    ? Object.freeze([])
    : Object.freeze([SOLVE_HELP_VIEW]);
}

/**
 * The address the shipped help opens, or null while the owner has not supplied one.
 */
export const SOLVE_HELP_ADDRESS: string | null = documentationAddress(SOLVE_DOCUMENTATION_URL);

/**
 * The Solve plugin's commands for a supplied documentation address.
 */
export function solveCommandsFor(value: unknown): CommandPlugin {
  return Object.freeze({ plugin: "solve", commands: solveHelpCommands(value) });
}

/**
 * The Solve plugin's commands, the same list for the page and the core: the help command once its
 * address is supplied, and none before.
 */
export const SOLVE_COMMANDS: CommandPlugin = solveCommandsFor(SOLVE_DOCUMENTATION_URL);
