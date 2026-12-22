/**
 * @module
 * Whether a model is set up, as the board store keeps it for the person (#107, #926): it lasts
 * across boards, setting the same answer changes nothing, and the context toolbar hears it change and nothing else the store does.
 */
import { assertEquals } from "@std/assert";
import { STORE_AGENTS } from "../src/agentsWatch.ts";
import { useBoardStore } from "../src/store/boardStore.ts";

/**
 * Back to a person with no agent set up.
 */
function reset(): void {
  useBoardStore.getState().setAgentsReady(false);
  useBoardStore.getState().reset();
}

Deno.test("store: the setup is the person's, a board opening keeps it", () => {
  reset();
  const store = useBoardStore.getState();
  assertEquals(store.agentsReady, false, "a build with no agent shows none");
  store.setAgentsReady(true);
  useBoardStore.getState().reset();
  assertEquals(useBoardStore.getState().agentsReady, true);
  reset();
});

Deno.test("store: setting the same answer changes nothing, and taking the agent away is heard", () => {
  reset();
  useBoardStore.getState().setAgentsReady(true);
  const same = useBoardStore.getState();
  useBoardStore.getState().setAgentsReady(true);
  assertEquals(useBoardStore.getState(), same, "the same state object");
  useBoardStore.getState().setAgentsReady(false);
  assertEquals(useBoardStore.getState().agentsReady, false);
  reset();
});

Deno.test("store watch: the toolbar hears the setup change, and nothing else the store does", () => {
  reset();
  let heard = 0;
  const stop = STORE_AGENTS.subscribe(() => heard++);
  assertEquals(STORE_AGENTS.ready(), false);
  useBoardStore.getState().setTool("hand");
  assertEquals(heard, 0);
  useBoardStore.getState().setAgentsReady(true);
  assertEquals([heard, STORE_AGENTS.ready()], [1, true]);
  useBoardStore.getState().setAgentsReady(true);
  assertEquals(heard, 1, "the same answer is not a change");
  stop();
  useBoardStore.getState().setAgentsReady(false);
  assertEquals(heard, 1, "stopped");
  reset();
});
