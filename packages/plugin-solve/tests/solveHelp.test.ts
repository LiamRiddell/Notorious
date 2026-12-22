/**
 * @module
 * Solve's Help guide (`solveHelp.ts`, `solvePage.ts`): `solve.help.open` is registered, with its
 * handler, only for a safe https documentation address, and its handler opens that address through
 * the port's `openAddress` and nothing else. While the owner has not supplied the address the
 * shipped plugin has no command and no handler, so nothing links to nothing. Boundary: the longest
 * address taken, one past it, a trailing slash. Hostile: every scheme but https, a crafted value
 * with a user name, spaces, control characters, zero-width marks or a line separator, look-alike
 * hosts, prototype names and values that are not strings.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import { pluginOfCommand } from "@notorious/plugins";
import { pluginPortStandIn, type PortCall } from "#plugin-port";
import {
  documentationAddress,
  MAX_DOCUMENTATION_URL,
  SOLVE_COMMANDS,
  SOLVE_DOCUMENTATION_URL,
  SOLVE_HELP_ADDRESS,
  SOLVE_HELP_COMMAND,
  SOLVE_HELP_VIEW,
  solveCommandsFor,
  solveHelpCommands,
} from "../src/solveHelp.ts";
import { SOLVE_PAGE, solveHandlersFor } from "../src/solvePage.ts";

/**
 * A documentation address as the owner might supply it.
 */
const SITE = "https://solve.example.org/docs/";

Deno.test("solve help: an https address is taken in the form the browser opens", () => {
  assertEquals(documentationAddress(SITE), SITE);
  assertEquals(documentationAddress("https://solve.example.org"), "https://solve.example.org/");
  assertEquals(
    documentationAddress("https://SOLVE.example.org/a?b=1#c"),
    "https://solve.example.org/a?b=1#c",
  );
  // Boundary: the longest address taken, and one character past it.
  const longest = `https://a.org/${"x".repeat(MAX_DOCUMENTATION_URL - 14)}`;
  assertEquals(longest.length, MAX_DOCUMENTATION_URL);
  assertEquals(documentationAddress(longest), longest);
  assertEquals(documentationAddress(`${longest}x`), null);
});

Deno.test("solve help: a crafted address is refused unless it is https", () => {
  // Every scheme but https, a sign-in, spaces, control and zero-width characters, markup, and every
  // value that is not a string.
  const refused = [
    "http://solve.example.org/docs",
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///C:/Windows/System32/calc.exe",
    "notorious://board/01HZX",
    "mailto:someone@example.org",
    "ftp://solve.example.org",
    "//solve.example.org/docs",
    "solve.example.org/docs",
    "https://",
    "https://user:secret@solve.example.org/",
    "https://user@solve.example.org/",
    " https://solve.example.org/",
    "https://solve.example.org/ docs",
    "https://solve.example.org/\ndocs",
    `https://solve.example.org/${String.fromCharCode(0)}`,
    `https://solve.example.org/${String.fromCharCode(0x200b)}`,
    `https://solve.example.org/${String.fromCharCode(0x2028)}`,
    `${String.fromCharCode(0xfeff)}https://solve.example.org/`,
    "<script>alert(1)</script>",
    "",
  ];
  for (const value of refused) assertEquals(documentationAddress(value), null, value);
  for (const value of [...VALUE_EDGES, ...PROTOTYPE_WORDS]) {
    assertEquals(documentationAddress(value), null, typeof value);
  }
  assertEquals(documentationAddress(new String(SITE)), null, "a boxed string is no string");
});

Deno.test("solve help: a look-alike host is answered in the form the browser opens, never as typed", () => {
  // A Cyrillic letter in the host: the browser opens its punycode form, and that is what is given.
  const lookAlike = `https://s${String.fromCharCode(0x043e)}lve.example.org/`;
  const address = documentationAddress(lookAlike);
  assert(address !== null && address.startsWith("https://xn--"), String(address));
});

Deno.test("solve help: the command and its handler come only with a safe address", () => {
  assertEquals(solveHelpCommands(SITE), [SOLVE_HELP_VIEW]);
  assertEquals(solveHelpCommands("http://solve.example.org/"), []);
  assertEquals(solveHelpCommands(null), []);
  assertEquals(Object.keys(solveHandlersFor(SITE)), [SOLVE_HELP_COMMAND]);
  assertEquals(Object.keys(solveHandlersFor("javascript:alert(1)")), []);
  assertEquals(Object.keys(solveHandlersFor(null)), []);
  assertEquals(solveCommandsFor(SITE).plugin, "solve");
});

Deno.test("solve help: the command is a person's view command the Solve plugin owns", () => {
  assertEquals(SOLVE_HELP_VIEW.name, "solve.help.open");
  assertEquals(SOLVE_HELP_VIEW.kind, "view", "a view command, never an MCP tool (ADR-0051)");
  assertEquals(SOLVE_HELP_VIEW.effect, "read");
  assertEquals(pluginOfCommand(SOLVE_HELP_COMMAND), "solve");
  const registry = createRegistry([solveCommandsFor(SITE)]);
  assert(registry.get(SOLVE_HELP_COMMAND) !== undefined);
  assertEquals(SOLVE_HELP_VIEW.input.read({}, "input"), {});
});

Deno.test("solve help: the handler opens the checked address and nothing else", () => {
  const calls: PortCall[] = [];
  const port = pluginPortStandIn({}, calls);
  const handler = solveHandlersFor(SITE)[SOLVE_HELP_COMMAND];
  assert(handler !== undefined);
  handler.run({}, port);
  // An input the person or a crafted call hands in changes nothing about where it goes.
  handler.run({ href: "javascript:alert(1)" }, port);
  // Nothing else on the port is reached: no navigation, no status line, no panel.
  assertEquals(calls, [
    { member: "openAddress", input: [SITE] },
    { member: "openAddress", input: [SITE] },
  ]);
});

Deno.test("solve help: until the owner supplies the address the shipped plugin offers no help", () => {
  assertEquals(SOLVE_DOCUMENTATION_URL, null);
  assertEquals(SOLVE_HELP_ADDRESS, null);
  assertEquals(SOLVE_COMMANDS.commands, []);
  assertStrictEquals(SOLVE_PAGE.commands, SOLVE_COMMANDS);
  assertEquals(Object.keys(SOLVE_PAGE.handlers ?? {}), []);
});
