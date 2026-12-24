import { assertEquals, assertThrows } from "@std/assert";
import { endOnboarding, FOCUS_FRAMES, focusFirstControl } from "../src/onboardingEnd.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Planning",
  parent: "1@1",
  index: 0,
  documentId: "01JB8Q00000000000000000BRD",
};

const APP: AppSnapshot = {
  vault: null,
  entries: [BOARD],
  recent: [],
  defaultLocation: "C:\Users\Sam\Documents\Notorious",
  person: "Sam",
};

/**
 * Puts the shared store at the start of the last onboarding step: the app is known, no board or
 * Settings is open, and onboarding is on step 4.
 */
function startStepFour(): void {
  const { openSettings, openBoard, setApp, setOnboarding } = useAppStore.getState();
  setApp(APP);
  openBoard(null);
  openSettings(null);
  setOnboarding({ step: 4, board: BOARD.id });
}

/**
 * Runs `check` on a store set at step 4, then puts the store back as it was found.
 */
function onStepFour(check: () => void): void {
  const original = useAppStore.getState();
  try {
    startStepFour();
    check();
  } finally {
    useAppStore.setState({ openSettings: original.openSettings });
    original.setOnboarding(null);
    original.openBoard(null);
    original.openSettings(null);
    original.setApp(null);
  }
}

Deno.test("endOnboarding: ends onboarding and opens the first project's board", () =>
  onStepFour(() => {
    endOnboarding(BOARD.id);
    assertEquals(useAppStore.getState().onboarding, null);
    assertEquals(useAppStore.getState().board, BOARD);
    assertEquals(useAppStore.getState().settings, null);
  }));

Deno.test("endOnboarding: opens Settings, Agents after the board, which does not close it", () =>
  onStepFour(() => {
    endOnboarding(BOARD.id, "agents");
    assertEquals(useAppStore.getState().onboarding, null);
    assertEquals(useAppStore.getState().board, BOARD);
    assertEquals(useAppStore.getState().settings, "agents");
  }));

Deno.test("endOnboarding: with the project skipped, opens no board and Settings only when asked", () =>
  onStepFour(() => {
    endOnboarding(null);
    assertEquals(useAppStore.getState().board, null);
    assertEquals(useAppStore.getState().settings, null);
    startStepFour();
    endOnboarding(null, "agents");
    assertEquals(useAppStore.getState().board, null);
    assertEquals(useAppStore.getState().settings, "agents");
  }));

Deno.test("endOnboarding: a board id that is not there, or a hostile one, opens nothing", () =>
  onStepFour(() => {
    for (const hostile of ["gone", "__proto__", "constructor", "", "2@1 ", "<img src=x>"]) {
      startStepFour();
      endOnboarding(hostile);
      assertEquals(useAppStore.getState().onboarding, null, hostile);
      assertEquals(useAppStore.getState().board, null, hostile);
    }
  }));

Deno.test("endOnboarding: when Settings cannot open, onboarding is still ended and the board is open", () =>
  onStepFour(() => {
    useAppStore.setState({
      openSettings: () => {
        throw new Error("settings failed");
      },
    });
    assertThrows(() => endOnboarding(BOARD.id, "agents"), Error, "settings failed");
    assertEquals(useAppStore.getState().onboarding, null);
    assertEquals(useAppStore.getState().board, BOARD);
  }));

/**
 * A stand-in for a page whose `selector` finds `found`.
 */
function pageWith(
  found: unknown,
): { querySelector: (selector: string) => unknown; asked: string[] } {
  const asked: string[] = [];
  return { asked, querySelector: (selector) => (asked.push(selector), found) };
}

Deno.test("after onboarding: the keyboard goes to the first control in the screen's main area", () => {
  let focused = 0;
  const page = pageWith({ focus: () => (focused += 1) });
  assertEquals(focusFirstControl(page), true);
  assertEquals(focused, 1);
  assertEquals(page.asked[0]?.startsWith("main "), true);
});

Deno.test("after onboarding: a screen with no control yet, or a hostile find, takes no focus and throws nothing", () => {
  assertEquals(focusFirstControl(pageWith(null)), false);
  assertEquals(focusFirstControl(pageWith("a string")), false);
  assertEquals(focusFirstControl(pageWith({ focus: "constructor" })), false);
  assertEquals(focusFirstControl(pageWith({})), false);
});

/**
 * How often the end of the setup puts the keyboard on the screen's first control, when the
 * keyboard rests on an element inside `holder`, or on the page itself.
 */
function focusesAfterSetup(holder: "main" | "[aria-modal='true']" | null): number {
  let focused = 0;
  let frames = 0;
  const resting = {
    closest: (selector: string) =>
      holder !== null && selector.split(", ").includes(holder) ? {} : null,
  };
  const page = {
    activeElement: resting,
    querySelector: () => ({ focus: () => (focused += 1) }),
  };
  // The setup's end looks for a control on each frame, so draw every frame it may use at once, and
  // put the real page back whatever happens.
  const before = [globalThis.document, globalThis.requestAnimationFrame];
  Reflect.set(globalThis, "document", page);
  Reflect.set(globalThis, "requestAnimationFrame", (draw: () => void) => {
    frames += 1;
    if (frames <= FOCUS_FRAMES) draw();
    return frames;
  });
  try {
    onStepFour(() => endOnboarding(null));
  } finally {
    Reflect.set(globalThis, "document", before[0]);
    Reflect.set(globalThis, "requestAnimationFrame", before[1]);
  }
  return focused;
}

Deno.test("after onboarding: the keyboard moves only when nothing on the next screen has it", () => {
  assertEquals(focusesAfterSetup(null), 1);
  assertEquals(focusesAfterSetup("main"), 0, "the person already put it somewhere");
  assertEquals(focusesAfterSetup("[aria-modal='true']"), 0, "an open sheet has it (#4212)");
});
