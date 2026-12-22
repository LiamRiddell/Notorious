/**
 * @module
 * What the presentations plugin hands the page (ADR-0364, ADR-0396): its commands, a handler for
 * each, the part of each open board and the layer drawn in place of the chrome. Composing the page
 * with it leaves nothing out, and composing again changes nothing. Its manifest names this package
 * and depends on frames, so with frames off it is off whatever its own switch says, and a stored
 * choice turns it on only once frames are on.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { composePage } from "@notorious/app/page";
import { PluginHost, PLUGINS } from "@notorious/plugins";
import { PRESENTATIONS_COMMANDS, PRESENTATIONS_PAGE } from "../module.ts";
import { PresentationsBoardPart } from "../src/presentBoardPart.ts";
import { presentHost } from "./presentHost.ts";

Deno.test("the presentations plugin hands the page its commands, handlers, part and layer", () => {
  assertEquals(PRESENTATIONS_PAGE.plugin, "presentations");
  assert(
    PRESENTATIONS_PAGE.commands === PRESENTATIONS_COMMANDS,
    "the same commands the core takes",
  );
  assertEquals(
    Object.keys(PRESENTATIONS_PAGE.handlers ?? {}),
    PRESENTATIONS_COMMANDS.commands.map((command) => command.name),
  );
  assertEquals(PRESENTATIONS_PAGE.presentingViews?.length, 1);
  const part = PRESENTATIONS_PAGE.boardPart?.(presentHost(["f1"]).host);
  assert(part instanceof PresentationsBoardPart);
  part.close();
});

Deno.test("the presentations plugin's manifest names its package and depends on frames", () => {
  const manifest = PLUGINS.find((plugin) => plugin.id === "presentations");
  assertEquals(manifest?.codePackage, "@notorious/plugin-presentations");
  assertEquals(manifest?.dependsOn, ["frames"]);
});

Deno.test("with frames off, presentations stay off whatever their own switch says", () => {
  // Every shipped plugin starts on (ADR-0424), frames and presentations among them.
  assert(new PluginHost().isEnabled("presentations"), "on in a default build");
  const host = new PluginHost({ stored: new Map([["presentations", true], ["frames", false]]) });
  assertEquals(host.isEnabled("presentations"), false, "frames are off");
  host.set("frames", true);
  assertEquals(host.isEnabled("presentations"), true);
  host.set("frames", false);
  assertEquals(host.isEnabled("presentations"), false, "turning frames off turns them off");
  host.set("frames", true);
  host.set("presentations", false);
  assertEquals(host.isEnabled("frames"), true, "frames work with presentations off");
});

Deno.test("composing the page with the presentations plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([PRESENTATIONS_PAGE]), { handlers: [], repeated: [], kinds: [] });
  assertEquals(composePage([PRESENTATIONS_PAGE]), {
    handlers: [],
    repeated: ["presentations"],
    kinds: [],
  });
});
