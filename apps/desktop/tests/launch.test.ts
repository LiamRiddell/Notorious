/**
 * The commands that run the app share one include list and one set of grants, in
 * tools/desktopApp.ts, and tools/tests/desktopApp.test.ts holds every one of them to the threads
 * the app starts (#1204). These tests hold what the shell and the page must agree on, and the
 * browser-tab command that runs the core outside `deno desktop`.
 */
import { assertEquals } from "@std/assert";
import {
  DEFAULT_TITLE_BAR_COLORS,
  FRAME_READY_EVENT,
  WINDOW_ACTIONS,
  WINDOW_BINDING,
} from "@notorious/shell";
import { TITLE_BAR_ACTIONS, TITLE_BAR_BINDING, TITLE_BAR_READY_EVENT } from "@notorious/ui";
import { GROUND_COLORS } from "../ui/canvasPage.ts";

const ROOT = new URL("../../../", import.meta.url);

async function task(name: string): Promise<string[]> {
  const config = JSON.parse(await Deno.readTextFile(new URL("deno.json", ROOT)));
  const command: unknown = config.tasks?.[name];
  if (typeof command !== "string") throw new Error(`deno.json has no task named ${name}`);
  return command.split(/\s+/);
}

/**
 * The network the app grants: any host, since the hosts of the models a person adds are not
 * known when the app is built (ADR-0213).
 */
const NET_FLAG = "--allow-net";

Deno.test("the app in a browser tab grants the same network as the app, and nothing more", async () => {
  const args = await task("page:dev");
  assertEquals(args.filter((arg) => arg.startsWith("--allow-net")), [NET_FLAG]);
  assertEquals(args.some((arg) => arg.startsWith("--allow-ffi")), false);
  assertEquals(args.includes("-A") || args.includes("--allow-all"), false);
  // ADR-0641, ADR-0687: the live task starts esbuild, which Deno cannot narrow, so it holds plain --allow-run.
  // The one-shot task keeps the narrow set, and neither task holds the system or the FFI.
  assertEquals(args.includes("--allow-run"), true);
  assertEquals(args.some((arg) => arg.startsWith("--allow-sys")), false);
  assertEquals((await task("page:dev:once")).includes("--allow-run"), false);
});

Deno.test("the title bar and the shell agree on the binding, the actions and the ready event", () => {
  assertEquals(TITLE_BAR_BINDING, WINDOW_BINDING);
  assertEquals(TITLE_BAR_READY_EVENT, FRAME_READY_EVENT);
  for (const action of TITLE_BAR_ACTIONS) {
    assertEquals(WINDOW_ACTIONS.some((known) => known === action), true, action);
  }
  assertEquals(GROUND_COLORS, DEFAULT_TITLE_BAR_COLORS);
});
