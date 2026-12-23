/**
 * After Windows closed the window without asking (Alt+F4, the taskbar) when quitting would
 * lose something, the core keeps the question for the next window, which asks once.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { follow, send, snapshotOf } from "../testing.ts";
import { removeWithRetry } from "#test-kit";

Deno.test("close asked: the next window reads it, and once seen it is cleared", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-close-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    const state = async () => {
      const reply = await send(bridge, { type: "app.state" });
      assert(reply.ok);
      return snapshotOf(reply.value).closeAsked;
    };
    assertEquals(await state(), false);
    await follow(bridge, "app");
    const { cursor } = await bridge.next(-1);
    core.askToClose();
    assertEquals(await state(), true);
    const { events } = await bridge.next(cursor);
    assert(
      events.some((event) => event.name === "app.changed" && event.topic === "app"),
      "the page is told to read again",
    );
    const seen = await send(bridge, { type: "app.close.seen" });
    assert(seen.ok);
    assertEquals(await state(), false);
    // Anything but an empty request is refused, as every bridge request is.
    const extra = await send(bridge, { type: "app.close.seen", close: true });
    assert(!extra.ok);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
});
