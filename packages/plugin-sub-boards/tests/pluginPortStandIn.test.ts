/**
 * @module
 * The shared board's port the plugin packages' handler tests stand on (`#plugin-port`, #1544):
 * every member answers quietly and records that it was reached, and a test's own members win.
 */
import { messageText } from "@notorious/app/plugin";
import { assert, assertEquals } from "@std/assert";
import { pluginPortStandIn, type PortCall } from "#plugin-port";

Deno.test("the stand-in answers every member quietly and records each call with its input", async () => {
  const calls: PortCall[] = [];
  const port = pluginPortStandIn({}, calls);
  // Each value member reads as empty, and each member that answers answers that nothing happened.
  assertEquals(port.selection, []);
  assertEquals(port.sidePanel, null);
  assertEquals(port.editing, false);
  assertEquals(port.part("comments"), undefined);
  assertEquals(port.savePreset(), false);
  assertEquals(port.applyPreset("preset"), false);
  assertEquals(port.setDefaultLine(), false);
  assertEquals(port.selectionEdits.changeable(), []);
  assertEquals(await port.selectionEdits.write([]), null);
  assertEquals([...port.drawn.blocks()], []);
  port.say("hello");
  await port.links.newSubBoard({ x: 1, y: 2 });
  // Every member called is recorded in order, a nested one by its path, values never.
  assertEquals(calls.map((call) => call.member), [
    "part",
    "savePreset",
    "applyPreset",
    "setDefaultLine",
    "selectionEdits.changeable",
    "selectionEdits.write",
    "drawn.blocks",
    "say",
    "links.newSubBoard",
  ]);
  // A call keeps what it was given.
  assertEquals(calls[7]?.input, ["hello"]);
  assertEquals(calls[8]?.input, [{ x: 1, y: 2 }]);
});

Deno.test("a test's own members replace the stand-ins, and a nested member is replaced whole", async () => {
  const said: string[] = [];
  const calls: PortCall[] = [];
  const port = pluginPortStandIn({
    selection: ["a", "b"],
    say: (message) => void said.push(messageText(message)),
    links: { newSubBoard: (at) => Promise.resolve(void said.push(`board at ${at?.x ?? "none"}`)) },
  }, calls);
  port.say("kept");
  await port.links.newSubBoard(null);
  assertEquals(said, ["kept", "board at none"]);
  assertEquals(port.selection, ["a", "b"]);
  // The overridden members are the test's own, so the stand-in records neither.
  assertEquals(calls, []);
  assert(port.copyImage !== pluginPortStandIn().copyImage);
});

Deno.test("a test's getter stays live, read each time a handler asks", () => {
  let open = false;
  const port = pluginPortStandIn({
    get layersOpen() {
      return open;
    },
    setLayersOpen: (to) => void (open = to),
  });
  assertEquals(port.layersOpen, false);
  port.setLayersOpen(true);
  assertEquals(port.layersOpen, true);
});

Deno.test("hostile input reaches a stand-in as given and is only recorded, never run", () => {
  const calls: PortCall[] = [];
  const port = pluginPortStandIn({}, calls);
  const hostile = JSON.parse('{"__proto__": {"polluted": true}, "constructor": "x"}');
  port.setConnectorPreviewStyle(hostile);
  port.say("<script>alert(1)</script>".repeat(10_000));
  assertEquals(calls.length, 2);
  assertEquals(Reflect.get({}, "polluted"), undefined);
  // Separate stand-ins never share their record.
  assertEquals(pluginPortStandIn().selection, []);
  assertEquals(calls.length, 2);
});
