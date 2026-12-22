/**
 * @module
 * The palette's words with every plugin's commands joined (parity pass 18): no row's title or
 * help shows a backtick or a command id, which a command's description writes for an agent
 * (`minutes`, `sessions`, board.block.duplicate), and every row still has its title.
 */
import "#every-plugin-model";
import { assert } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import { paletteRows } from "@notorious/app/page";
import { CORE_PLUGIN_PACKAGES } from "../core.ts";

/**
 * A backtick, a dotted command id or an MCP tool's name.
 */
const MARKED =
  /`|\b[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){2,}\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+){2,}\b/;

Deno.test("palette: no row of any plugin shows a backtick or a command id", () => {
  const rows = paletteRows(createRegistry(CORE_PLUGIN_PACKAGES), () => true, "windows");
  assert(rows.some((row) => row.name === "app.timer.start"), "the timers' commands are listed");
  for (const row of rows) {
    assert(row.title.length > 0, row.name);
    assert(!MARKED.test(row.title), `${row.name} title: ${row.title}`);
    assert(!MARKED.test(row.help), `${row.name} help: ${row.help}`);
  }
});
