/**
 * @module
 * The minimap's preference and the narrow window (#133): M and the toggle keep the device's
 * preference in a wide window and show the minimap only for now in a narrow one; a change that
 * came from the preference is never written back; and a kept value that is not a choice leaves
 * the minimap hidden, as it is until asked for (ADR-0462).
 */
import { assertEquals } from "@std/assert";
import {
  applyMinimapPreference,
  followMinimap,
  minimapKeptVisible,
  minimapPreference,
} from "../src/minimapPreference.ts";
import { minimapShows, useBoardStore } from "../src/store/boardStore.ts";

/**
 * Puts the store back to a wide window with the minimap shown.
 */
function fresh(): void {
  useBoardStore.setState({ minimapVisible: true, narrowWindow: false, minimapPeek: false });
}

Deno.test("minimap preference: only shown shows it, anything else reads as hidden", () => {
  assertEquals(minimapPreference(true), "shown");
  assertEquals(minimapPreference(false), "hidden");
  assertEquals(minimapKeptVisible("shown"), true);
  for (
    const kept of [
      "hidden",
      undefined,
      null,
      "",
      "SHOWN",
      "__proto__",
      0,
      {},
      "x".repeat(10_000),
    ]
  ) {
    assertEquals(minimapKeptVisible(kept), false, String(kept));
  }
});

Deno.test("minimap preference: a board starts with the minimap hidden", () => {
  useBoardStore.setState(useBoardStore.getInitialState());
  assertEquals(useBoardStore.getState().minimapVisible, false);
  assertEquals(minimapShows(useBoardStore.getState()), false);
});

Deno.test("minimap preference: a wide window keeps the person's choice and writes it", () => {
  fresh();
  let kept: unknown = "shown";
  const written: string[] = [];
  const stop = followMinimap(() => kept, (value) => {
    written.push(value);
    kept = value;
  });
  try {
    useBoardStore.getState().showMinimap(false);
    assertEquals(minimapShows(useBoardStore.getState()), false);
    assertEquals(written, ["hidden"]);
    // The same choice again writes nothing.
    useBoardStore.getState().showMinimap(false);
    assertEquals(written, ["hidden"]);
    // Another window's change arrives as the preference and is not echoed back.
    kept = "shown";
    applyMinimapPreference(kept);
    assertEquals(useBoardStore.getState().minimapVisible, true);
    assertEquals(written, ["hidden"]);
  } finally {
    stop();
  }
});

Deno.test("minimap preference: a narrow window hides it, and its toggle shows it only for now", () => {
  fresh();
  const written: string[] = [];
  const stop = followMinimap(() => "shown", (value) => void written.push(value));
  try {
    const store = useBoardStore.getState();
    store.setNarrowWindow(true);
    assertEquals(minimapShows(useBoardStore.getState()), false, "hidden on its own");
    useBoardStore.getState().showMinimap(true);
    assertEquals(minimapShows(useBoardStore.getState()), true, "shown over the board");
    useBoardStore.getState().showMinimap(false);
    assertEquals(minimapShows(useBoardStore.getState()), false);
    useBoardStore.getState().showMinimap(true);
    // Widening goes back to the preference; narrowing again hides it once more.
    useBoardStore.getState().setNarrowWindow(false);
    assertEquals(minimapShows(useBoardStore.getState()), true);
    useBoardStore.getState().setNarrowWindow(true);
    assertEquals(minimapShows(useBoardStore.getState()), false);
    assertEquals(written, [], "a narrow window never changes the preference");
  } finally {
    stop();
    fresh();
  }
});

Deno.test("minimap preference: no preference yet leaves the store as it is", () => {
  fresh();
  useBoardStore.getState().setMinimapVisible(false);
  applyMinimapPreference(undefined);
  assertEquals(useBoardStore.getState().minimapVisible, false);
  fresh();
});
